import SwiftData
import XCTest
@testable import FitnessApp

final class CoachValidationTests: XCTestCase {
    func testOlderOrKeyedProxiesCannotClaimOfflineMode() throws {
        let legacy = Data(#"{"ok":true,"hasApiKey":false,"defaultModel":"model"}"#.utf8)
        var health = try JSONDecoder().decode(CoachProxyHealthResponse.self, from: legacy)
        XCTAssertFalse(health.isOfflineCoach)
        health.coachMode = "mock"
        health.hasApiKey = true
        XCTAssertFalse(health.isOfflineCoach)
        health.hasApiKey = false
        XCTAssertTrue(health.isOfflineCoach)
        health.ok = false
        XCTAssertFalse(health.isOfflineCoach)
    }

    func testHostedCoachIsBlockedBeforeNetworkAccessInTests() async throws {
        let client = try LocalCoachClient(endpointString: LocalCoachClient.hostedEndpointString)
        do {
            _ = try await client.guardedCoachRequest(URLRequest(url: client.endpoint))
            XCTFail("A test must never send a model request to the hosted proxy")
        } catch CoachClientError.offlineCoachRequired {}
    }

    func testOfflineCoachRequestCarriesTheMockRequirement() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [CoachServerStub.self]
        var client = try LocalCoachClient(endpointString: CoachServerStub.endpoint, allowsLocalEndpoints: true)
        client.session = URLSession(configuration: config)
        defer { client.session.invalidateAndCancel() }
        let request = try await client.guardedCoachRequest(URLRequest(url: client.endpoint))
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Lockin-Require-Mock"), "1")
    }

    func testProxyUnavailableErrorExplainsHostedProxyChecks() throws {
        let endpoint = try XCTUnwrap(URL(string: LocalCoachClient.hostedEndpointString))
        let error = CoachClientError.proxyUnavailable(endpoint, URLError(.cannotConnectToHost))
        let message = try XCTUnwrap(error.errorDescription)

        XCTAssertTrue(message.contains("hosted coach proxy is not reachable"))
        XCTAssertTrue(message.contains("Coolify deployment"))
        XCTAssertTrue(message.contains("https://lockin.elevenfactor.com"))
    }

    func testProxyUnavailableErrorExplainsLocalProxyStart() throws {
        let endpoint = try XCTUnwrap(URL(string: "http://127.0.0.1:8787/generate-week-plan"))
        let error = CoachClientError.proxyUnavailable(endpoint, URLError(.cannotConnectToHost))
        let message = try XCTUnwrap(error.errorDescription)

        XCTAssertTrue(message.contains("local coach proxy"))
        XCTAssertTrue(message.contains("npm run dev"))
    }

    func testMissingAPIKeyErrorExplainsProxyEnvironment() {
        let error = CoachClientError.invalidStatus(500, "OPENAI_API_KEY is not set")
        let message = error.localizedDescription

        XCTAssertTrue(message.contains("OPENAI_API_KEY is not set"))
        XCTAssertTrue(message.contains("Coolify environment variables"))
    }

    func testMissingGarminRouteErrorExplainsProxyRedeploy() throws {
        let endpoint = try XCTUnwrap(URL(string: "https://lockin.elevenfactor.com/garmin/connect"))
        let error = CoachClientError.missingGarminRoute(endpoint)
        let message = error.localizedDescription

        XCTAssertTrue(message.contains("/garmin/connect"))
        XCTAssertTrue(message.contains("Redeploy the coach proxy"))
        XCTAssertTrue(message.contains("GARMIN_SERVICE_URL"))
    }

    func testMissingCoachChatRouteErrorExplainsHostedRedeployOrDebugEndpoint() throws {
        let endpoint = try XCTUnwrap(URL(string: "https://lockin.elevenfactor.com/coach-chat"))
        let error = CoachClientError.missingCoachChatRoute(endpoint)
        let message = error.localizedDescription

        XCTAssertTrue(message.contains("/coach-chat"))
        XCTAssertTrue(message.contains("COACH_PROXY_ENDPOINT"))
        XCTAssertTrue(message.contains("redeploy"))
    }

    func testMissingCoachChatRouteErrorExplainsLocalProxyRestart() throws {
        let endpoint = try XCTUnwrap(URL(string: "http://192.168.1.20:8787/coach-chat"))
        let error = CoachClientError.missingCoachChatRoute(endpoint)
        let message = error.localizedDescription

        XCTAssertTrue(message.contains("local coach proxy"))
        XCTAssertTrue(message.contains("npm run dev"))
    }

    func testSimulatorDevelopmentEndpointFallsBackToLoopbackProxy() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: [:], isSimulator: true),
            "http://127.0.0.1:8787/generate-week-plan"
        )
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: ["COACH_PROXY_ENDPOINT": "   "], isSimulator: true),
            "http://127.0.0.1:8787/generate-week-plan"
        )
    }

    func testPhysicalDeviceDevelopmentEndpointFallsBackToHostedProxy() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: [:], isSimulator: false),
            LocalCoachClient.hostedEndpointString
        )
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: ["COACH_PROXY_ENDPOINT": "   "], isSimulator: false),
            LocalCoachClient.hostedEndpointString
        )
    }

    func testPhysicalDeviceDevelopmentEndpointHonorsBundledLanEndpoint() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(
                environment: [:],
                isSimulator: false,
                bundledEndpoint: "http://192.168.1.20:8787/generate-week-plan"
            ),
            "http://192.168.1.20:8787/generate-week-plan"
        )
    }

    func testPhysicalDeviceDevelopmentEndpointIgnoresBundledLoopbackEndpoint() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(
                environment: [:],
                isSimulator: false,
                bundledEndpoint: "http://127.0.0.1:8787/generate-week-plan"
            ),
            LocalCoachClient.hostedEndpointString
        )
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(
                environment: [:],
                isSimulator: false,
                bundledEndpoint: "$(COACH_PROXY_ENDPOINT)"
            ),
            LocalCoachClient.hostedEndpointString
        )
    }

    func testDevelopmentEndpointEnvironmentOverrideWinsOverBundledEndpoint() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(
                environment: ["COACH_PROXY_ENDPOINT": "http://192.168.1.30:8787"],
                isSimulator: false,
                bundledEndpoint: "http://192.168.1.20:8787"
            ),
            "http://192.168.1.30:8787"
        )
    }

    func testDevelopmentEndpointHonorsSchemeEnvironmentOverride() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: ["COACH_PROXY_ENDPOINT": "http://192.168.1.20:8787"], isSimulator: true),
            "http://192.168.1.20:8787"
        )
    }

    func testPhysicalDeviceDevelopmentEndpointIgnoresLoopbackOverride() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: ["COACH_PROXY_ENDPOINT": "http://127.0.0.1:8787"], isSimulator: false),
            LocalCoachClient.hostedEndpointString
        )
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: ["COACH_PROXY_ENDPOINT": "localhost:8787"], isSimulator: false),
            LocalCoachClient.hostedEndpointString
        )
    }

    func testPhysicalDeviceDevelopmentEndpointAllowsLanOverride() {
        XCTAssertEqual(
            LocalCoachClient.resolvedDevelopmentEndpoint(environment: ["COACH_PROXY_ENDPOINT": "http://192.168.1.20:8787"], isSimulator: false),
            "http://192.168.1.20:8787"
        )
    }

    func testHostedEndpointStringPointsAtProductionProxy() {
        XCTAssertEqual(LocalCoachClient.hostedEndpointString, "https://lockin.elevenfactor.com/generate-week-plan")
    }

    func testCoachClientNormalizesBareHostedProxyHost() throws {
        let client = try LocalCoachClient(endpointString: "lockin.elevenfactor.com")

        XCTAssertEqual(client.endpoint.absoluteString, "https://lockin.elevenfactor.com/generate-week-plan")
    }

    func testCoachClientRejectsNonHostedProxyHostsWhenLocalEndpointsDisallowed() {
        // Release behavior: only the hosted proxy over https is accepted.
        XCTAssertThrowsError(try LocalCoachClient(endpointString: "127.0.0.1:8787", allowsLocalEndpoints: false))
        XCTAssertThrowsError(try LocalCoachClient(endpointString: "http://localhost:8787/generate-week-plan", allowsLocalEndpoints: false))
        XCTAssertThrowsError(try LocalCoachClient(endpointString: "http://172.20.10.3:8790/generate-week-plan", allowsLocalEndpoints: false))
        XCTAssertThrowsError(try LocalCoachClient(endpointString: "http://lockin.elevenfactor.com/generate-week-plan", allowsLocalEndpoints: false))
    }

    func testCoachClientAcceptsLoopbackAndPrivateHostsForLocalDevelopment() throws {
        XCTAssertEqual(
            try LocalCoachClient(endpointString: "http://127.0.0.1:8787", allowsLocalEndpoints: true).endpoint.absoluteString,
            "http://127.0.0.1:8787/generate-week-plan"
        )
        XCTAssertNoThrow(try LocalCoachClient(endpointString: "http://localhost:8787/generate-week-plan", allowsLocalEndpoints: true))
        XCTAssertNoThrow(try LocalCoachClient(endpointString: "http://192.168.1.20:8787/generate-week-plan", allowsLocalEndpoints: true))
        XCTAssertNoThrow(try LocalCoachClient(endpointString: "http://172.20.10.3:8790/generate-week-plan", allowsLocalEndpoints: true))
        XCTAssertNoThrow(try LocalCoachClient(endpointString: "http://10.0.0.5:8787", allowsLocalEndpoints: true))
    }

    func testCoachClientDefaultsBarePrivateHostsToHTTPForLocalDevelopment() throws {
        let client = try LocalCoachClient(endpointString: "192.168.1.20:8787", allowsLocalEndpoints: true)

        XCTAssertEqual(client.endpoint.absoluteString, "http://192.168.1.20:8787/generate-week-plan")
    }

    func testCoachClientRejectsPublicHTTPHostsEvenWithLocalEndpointsAllowed() {
        XCTAssertThrowsError(try LocalCoachClient(endpointString: "http://example.com/generate-week-plan", allowsLocalEndpoints: true))
        XCTAssertThrowsError(try LocalCoachClient(endpointString: "http://8.8.8.8:8787", allowsLocalEndpoints: true))
    }

    func testCoachClientStillAcceptsHostedProxyWithLocalEndpointsAllowed() {
        XCTAssertNoThrow(try LocalCoachClient(endpointString: LocalCoachClient.hostedEndpointString, allowsLocalEndpoints: true))
    }

    func testLegacyIntensityMapsCommonHostedTerms() {
        XCTAssertEqual(PlannedEffortLabel.fromLegacyIntensity("challenging"), .hard)
        XCTAssertEqual(PlannedEffortLabel.fromLegacyIntensity("warm-up"), .light)
        XCTAssertEqual(PlannedEffortLabel.fromLegacyIntensity("support"), .medium)
    }

    func testCoachPlanRequestEncodesSelectedModel() throws {
        let request = CoachPlanRequest(
            userId: LockinCurrentUser.username,
            model: "gpt-5.5",
            baseline: CoachBaseline(pullUps: 1, pushUps: 2, plankSeconds: 30),
            goals: CoachGoals(pullUps: 10, pushUps: 20, plankSeconds: 120),
            profileNotes: "Left elbow gets cranky after high pull volume.",
            weekStart: Date(timeIntervalSince1970: 0),
            weeklySessions: 3,
            trainingDays: ["monday", "wednesday", "friday"],
            trainingDayOffsets: [1, 3, 5],
            equipment: ["pullUpBar"],
            targetDate: Date(timeIntervalSince1970: 86_400),
            trainingLogs: [
                CoachLog(
                    id: UUID().uuidString,
                    sessionId: UUID().uuidString,
                    completedAt: Date(timeIntervalSince1970: 0),
                    pullUps: 1,
                    pushUps: 2,
                    plankSeconds: 30,
                    loggedPullUps: true,
                    loggedPushUps: true,
                    loggedPlankSeconds: true,
                    rpe: 7,
                    painLevel: 2,
                    fatigueLevel: 5,
                    notes: "Felt shoulder tightness near the end."
                )
            ],
            plannedSessions: []
        )

        let data = try JSONEncoder.coachEncoder.encode(request)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])

        XCTAssertEqual(object["model"] as? String, "gpt-5.5")
        XCTAssertEqual(object["userId"] as? String, LockinCurrentUser.username)
        XCTAssertEqual(object["profileNotes"] as? String, "Left elbow gets cranky after high pull volume.")
        XCTAssertEqual(object["trainingDays"] as? [String], ["monday", "wednesday", "friday"])
        XCTAssertEqual(object["trainingDayOffsets"] as? [Int], [1, 3, 5])
        let logs = try XCTUnwrap(object["trainingLogs"] as? [[String: Any]])
        let firstLog = try XCTUnwrap(logs.first)
        XCTAssertEqual(firstLog["notes"] as? String, "Felt shoulder tightness near the end.")
    }

    func testCoachPlanRequestIncludesPreviousPrescriptions() throws {
        let scheduledDate = Date()
        let session = WorkoutSession(
            scheduledDate: scheduledDate,
            title: "Pull plan",
            weekIndex: 1,
            focus: .pull,
            summary: "AI: Pull work"
        )
        let prescription = SetPrescription(
            sessionId: session.id,
            blockId: UUID(),
            orderIndex: 0,
            exercise: .pullUp,
            sets: 3,
            targetReps: 4,
            restSeconds: 120,
            intensity: "Hard",
            plannedEffort: .hard("Build strict pull-up capacity.")
        )
        let profile = UserProfile(
            targetDate: Date(timeIntervalSince1970: 86_400),
            weeklySessions: 1,
            equipment: [.pullUpBar],
            baselinePullUps: 3,
            baselinePushUps: 15,
            baselinePlankSeconds: 45
        )

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [session],
            prescriptions: [prescription],
            weekStart: scheduledDate.addingTimeInterval(86_400)
        )

        XCTAssertEqual(request.userId, profile.id.uuidString)
        let exercise = try XCTUnwrap(request.plannedSessions.first?.exercises.first)
        XCTAssertEqual(exercise.exercise, "pullUp")
        XCTAssertEqual(exercise.sets, 3)
        XCTAssertEqual(exercise.targetReps, 4)
        XCTAssertEqual(exercise.restSeconds, 120, "a block of shorter rests starts from these")
        XCTAssertEqual(exercise.plannedEffortLabel, "hard")
        XCTAssertEqual(exercise.plannedEffortStimulus, "strength")
    }

    func testMakeCoachRequestCarriesPlannedVsActualRPECalibration() throws {
        let now = Date()
        let profile = UserProfile(
            targetDate: now.addingTimeInterval(86_400),
            weeklySessions: 1,
            equipment: [.pullUpBar],
            baselinePullUps: 3,
            baselinePushUps: 15,
            baselinePlankSeconds: 45
        )
        let session = WorkoutSession(
            scheduledDate: now,
            title: "Pull calibration",
            weekIndex: 1,
            focus: .pull,
            status: .completed,
            summary: "AI: Pull work",
            plannedEffort: PlannedEffort.hard("Pull day should feel productive.")
        )
        let log = PerformanceLog(
            sessionId: session.id,
            completedAt: now,
            pullUps: 4,
            pushUps: 15,
            plankSeconds: 45,
            rpe: 4,
            plannedRPE: 7,
            plannedEffortLabelAtLog: .hard,
            plannedEffortReasonAtLog: "Pull day should feel productive.",
            painLevel: 0,
            fatigueLevel: 2,
            notes: "Finished with plenty left."
        )

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [log],
            sessions: [session],
            weekStart: currentWeekStart()
        )

        let coachLog = try XCTUnwrap(request.trainingLogs.first)
        XCTAssertEqual(coachLog.plannedRPE, 7)
        XCTAssertEqual(coachLog.actualRPE, 4)
        XCTAssertEqual(coachLog.rpeDelta, -3)
        XCTAssertEqual(coachLog.rpeSummary, "RPE - Planned 7 | Actual 4")
        XCTAssertEqual(coachLog.plannedEffortLabel, "hard")
        XCTAssertEqual(coachLog.plannedEffortReason, "Pull day should feel productive.")
    }

    func testCoachModelCatalogFallsBackForEmptySelection() {
        XCTAssertEqual(CoachModelCatalog.normalized("  "), CoachModelCatalog.defaultModelID)
        XCTAssertEqual(CoachModelCatalog.normalized(" gpt-5.5 "), "gpt-5.5")
    }

    func testCoachVerdictFreshnessUsesSourceLogIDWhenAvailable() {
        let latestLog = PerformanceLog(
            sessionId: UUID(),
            completedAt: Date(timeIntervalSince1970: 200),
            pullUps: 5,
            pushUps: 20,
            plankSeconds: 60,
            rpe: 7,
            painLevel: 0,
            fatigueLevel: 5,
            notes: "Latest session"
        )
        let currentVerdict = coachVerdictFixture(
            sourceLogId: latestLog.id,
            createdAt: Date(timeIntervalSince1970: 100)
        )
        let oldVerdict = coachVerdictFixture(
            sourceLogId: UUID(),
            createdAt: Date(timeIntervalSince1970: 300)
        )

        XCTAssertFalse(coachVerdictNeedsRefresh(latestLog: latestLog, latestVerdict: currentVerdict))
        XCTAssertTrue(coachVerdictNeedsRefresh(latestLog: latestLog, latestVerdict: oldVerdict))
        XCTAssertTrue(coachVerdictNeedsRefresh(latestLog: latestLog, latestVerdict: nil))
        XCTAssertFalse(coachVerdictNeedsRefresh(latestLog: nil, latestVerdict: currentVerdict))
    }

    func testCoachVerdictFreshnessFallsBackToTimestampsForLegacyVerdicts() {
        let latestLog = PerformanceLog(
            sessionId: UUID(),
            completedAt: Date(timeIntervalSince1970: 200),
            pullUps: 5,
            pushUps: 20,
            plankSeconds: 60,
            rpe: 7,
            painLevel: 0,
            fatigueLevel: 5,
            notes: "Latest session"
        )
        let staleLegacyVerdict = coachVerdictFixture(sourceLogId: nil, createdAt: Date(timeIntervalSince1970: 100))
        let currentLegacyVerdict = coachVerdictFixture(sourceLogId: nil, createdAt: Date(timeIntervalSince1970: 300))

        XCTAssertTrue(coachVerdictNeedsRefresh(latestLog: latestLog, latestVerdict: staleLegacyVerdict))
        XCTAssertFalse(coachVerdictNeedsRefresh(latestLog: latestLog, latestVerdict: currentLegacyVerdict))
    }

    // The Coach screen read every past race as "Race week" (audit, 14 Nov 2026).
    func testCoachRaceCountdownSaysHowLongAgoAPastRaceWas() throws {
        let (calendar, race, day) = try raceOn31October()

        XCTAssertEqual(coachRaceCountdownText(raceDate: race, now: day(14), calendar: calendar), "Raced 14 days ago")
        XCTAssertEqual(coachRaceCountdownText(raceDate: race, now: day(1), calendar: calendar), "Raced 1 day ago")
        XCTAssertEqual(coachRaceCountdownText(raceDate: race, now: day(0), calendar: calendar), "Race day")
        XCTAssertEqual(coachRaceCountdownText(raceDate: race, now: day(-3), calendar: calendar), "1 week")
        XCTAssertEqual(coachRaceCountdownText(raceDate: race, now: day(-15), calendar: calendar), "3 weeks")
    }

    func testCoachRaceRowIsTitledRaceOnceTheRaceHasPassed() throws {
        let (calendar, race, day) = try raceOn31October()

        XCTAssertEqual(coachRaceCountdownTitle(raceDate: race, now: day(14), calendar: calendar), "Race")
        XCTAssertEqual(coachRaceCountdownTitle(raceDate: race, now: day(1), calendar: calendar), "Race")
        XCTAssertEqual(coachRaceCountdownTitle(raceDate: race, now: day(0), calendar: calendar), "Weeks to race")
        XCTAssertEqual(coachRaceCountdownTitle(raceDate: race, now: day(-15), calendar: calendar), "Weeks to race")
    }

    func testCoachRaceLensSaysHowLongAgoAPastRaceWas() throws {
        let (calendar, race, day) = try raceOn31October()

        XCTAssertEqual(coachRaceLensText(raceName: "Trail 54K", raceDate: race, now: day(14), calendar: calendar), "Raced 14 days ago: Trail 54K")
        XCTAssertEqual(coachRaceLensText(raceName: "Trail 54K", raceDate: race, now: day(0), calendar: calendar), "Race day: Trail 54K")
        XCTAssertEqual(coachRaceLensText(raceName: "Trail 54K", raceDate: race, now: day(-98), calendar: calendar), "14 weeks to Trail 54K")
    }

    // Settings' race sign read "Today" for a past race (Today hides past races).
    // The trailing slot is a fixed 20pt countdown, so a past race says how
    // long ago in the eyebrow line and leaves the slot empty.
    func testRaceSignSaysHowLongAgoInTheEyebrowOnceTheRaceHasPassed() throws {
        let (calendar, race, day) = try raceOn31October()

        XCTAssertEqual(raceSignEyebrow(race, now: day(14), calendar: calendar), "Raced 14 days ago")
        XCTAssertEqual(raceSignEyebrow(race, now: day(1), calendar: calendar), "Raced 1 day ago")
        XCTAssertEqual(raceCountdownText(race, now: day(14), calendar: calendar), "")
        XCTAssertEqual(raceCountdownText(race, now: day(1), calendar: calendar), "")
    }

    func testRaceSignCountsDownUntilRaceDay() throws {
        let (calendar, race, day) = try raceOn31October()

        XCTAssertTrue(raceSignEyebrow(race, now: day(0), calendar: calendar).hasPrefix("Race day, "))
        XCTAssertTrue(raceSignEyebrow(race, now: day(-21), calendar: calendar).hasPrefix("Race day, "))
        XCTAssertEqual(raceCountdownText(race, now: day(0), calendar: calendar), "Today")
        XCTAssertEqual(raceCountdownText(race, now: day(-1), calendar: calendar), "1 day")
        XCTAssertEqual(raceCountdownText(race, now: day(-13), calendar: calendar), "13 days")
        XCTAssertEqual(raceCountdownText(race, now: day(-21), calendar: calendar), "3 wk")
    }

    /// The athlete's 54 km race on 31 Oct 2026 (local midnight, Amsterdam), and 15:00 on the day `offset` days later.
    private func raceOn31October() throws -> (Calendar, Date, (Int) -> Date) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "Europe/Amsterdam"))
        let race = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 10, day: 31)))
        let day = { (offset: Int) in calendar.date(byAdding: DateComponents(day: offset, hour: 15), to: race)! }
        return (calendar, race, day)
    }

    func testCoachVerdictHumanizesWatchItemsAndUsesDomainReads() {
        let verdict = CoachVerdict(
            sourceLogId: nil,
            headline: "Recovery needed",
            summary: "Keep the next step simple.",
            latestChange: "Fallback running",
            recommendation: "Fallback strength",
            runningRead: "Running volume rose quickly; keep the next run easy.",
            strengthRead: "Strength stays supportive while pain settles.",
            nextStep: "Keep the next session easy.",
            watchItems: ["recent_pain_level_4_or_higher", "recent_effort_above_plan"],
            shouldUpdatePlan: true,
            contextState: "recovery_needed",
            safetyFlags: []
        )

        XCTAssertEqual(verdict.runningRead, "Running volume rose quickly; keep the next run easy.")
        XCTAssertEqual(verdict.strengthRead, "Strength stays supportive while pain settles.")
        XCTAssertEqual(verdict.nextStep, "Keep the next session easy.")
        XCTAssertEqual(verdict.watchItems, ["Pain reached 4/10 recently", "Effort has been higher than planned"])
    }

    func testCoachVerdictPersistsStructuredEvaluationAndSnapshot() {
        let response = CoachVerdictResponse(
            headline: "On track",
            summary: "Adherence is good and readiness is clear.",
            latestChange: "Recent work is steady.",
            recommendation: "Keep the next session controlled.",
            runningRead: "Running stays steady.",
            strengthRead: "Strength stays productive.",
            nextStep: "Complete today's session.",
            watchItems: [],
            shouldUpdatePlan: false,
            contextState: "building",
            safetyFlags: [],
            evaluation: CoachEvaluationResponse(
                status: "on_track",
                statusLabel: "On track",
                adherence: CoachAdherenceEvaluationResponse(
                    standardPct: 80,
                    band: "on_track",
                    completedPct: 83,
                    dueSessions: 6,
                    completedSessions: 5,
                    partialSessions: 0,
                    deloadSessions: 0,
                    missedSessions: 1,
                    futureSessionsExcluded: 2,
                    rationale: "83% meets the 80% adherence standard. 2 future sessions excluded."
                ),
                readiness: CoachReadinessEvaluationResponse(
                    state: "building",
                    painOrFatigueFlag: false,
                    hrvGate: "ok-for-hard",
                    trainingReadiness: 71,
                    riskFlags: [],
                    rationale: "No current readiness gate is blocking normal work."
                ),
                progress: CoachProgressEvaluationResponse(
                    state: "holding",
                    trendLabel: "flat",
                    flatGoalMetrics: [],
                    rationale: "Progress is holding rather than clearly moving forward."
                ),
                planDecision: CoachPlanDecisionResponse(
                    action: "keep_plan",
                    shouldUpdatePlan: false,
                    rationale: "The current plan is still the right structure."
                ),
                nextAction: "Complete today's session."
            ),
            snapshot: CoachSnapshotResponse(
                version: 1,
                generatedAt: "2026-06-28T12:00:00.000Z",
                status: "on_track",
                statusLabel: "On track",
                adherencePct: 83,
                readinessState: "building",
                planDecision: "keep_plan",
                shouldUpdatePlan: false,
                nextAction: "Complete today's session.",
                facts: ["Adherence 83%", "Readiness building"]
            )
        )

        let verdict = CoachVerdict(response: response, sourceLogId: nil)

        XCTAssertEqual(verdict.evaluationStatus, "on_track")
        XCTAssertEqual(verdict.evaluationStatusLabel, "On track")
        XCTAssertEqual(verdict.adherencePct, 83)
        XCTAssertEqual(verdict.adherenceLabel, "83%")
        XCTAssertEqual(verdict.adherenceDetail, "6 due, 2 future excluded")
        XCTAssertEqual(verdict.planDecisionLabel, "Keep plan")
        XCTAssertTrue(verdict.coachEvaluationReasons.contains("No current readiness gate is blocking normal work."))
        XCTAssertFalse(verdict.coachSnapshotRaw.isEmpty)
    }

    func testRejectsMaxOutputPlanWhenItIsNotATest() {
        let response = CoachPlanResponse(
            summary: "Too hot",
            contextState: "building",
            safetyFlags: [],
            sessions: [
                CoachSessionResponse(
                    title: "Bad pull day",
                    dayOffset: 1,
                    focus: "pull",
                    plannedEffort: .effort(label: "max_output", targetRPE: 10, targetRIR: 0, stimulus: "strength"),
                    purpose: "Too much work",
                    estimatedDurationMinutes: 20,
                    progressionRationale: "Unsafe",
                    safetyNotes: [],
                    loggingFieldsRequired: ["pullUps"],
                    exercises: [
                        CoachExerciseResponse(exercise: "pullUp", sets: 8, reps: 20, seconds: 0, restSeconds: 30, intensity: "Max", plannedEffort: .effort(label: "max_output", targetRPE: 10, targetRIR: 0, stimulus: "strength"))
                    ]
                )
            ]
        )

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 1,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date()
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("max output") })
    }

    func testRejectsAIPlanForToday() {
        var response = CoachPlanResponse.balancedFixture()
        response.sessions[0].dayOffset = 0

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date()
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("day offset 0 is today") })
    }

    func testRejectsAIPlanOutsideSelectedTrainingDays() {
        var response = CoachPlanResponse.balancedFixture()
        response.sessions = [
            CoachPlanResponse.mixedFixture(title: "Monday", dayOffset: 1),
            CoachPlanResponse.mixedFixture(title: "Rest day leak", dayOffset: 4),
            CoachPlanResponse.mixedFixture(title: "Friday", dayOffset: 5)
        ]

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 3,
                trainingDays: [.monday, .wednesday, .friday],
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date(timeIntervalSince1970: 0)
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("rest day") })
    }

    func testAcceptsAIPlanWithFewerSessionsThanSelectedFutureTrainingDays() throws {
        let weekStart = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 6, day: 7)))
        var response = CoachPlanResponse.balancedFixture()
        response.sessions = [
            CoachPlanResponse.mixedFixture(title: "Monday", dayOffset: 1),
            CoachPlanResponse.mixedFixture(title: "Wednesday", dayOffset: 3)
        ]

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                trainingDays: [.monday, .wednesday, .friday, .saturday],
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart
        )

        XCTAssertEqual(result.status, .accepted)
        XCTAssertTrue(result.messages.isEmpty)
    }

    func testRejectsAIPlanWithMoreSessionsThanSelectedFutureTrainingDays() throws {
        let weekStart = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 6, day: 7)))
        let response = CoachPlanResponse.balancedFixture()

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 2,
                trainingDays: [.friday, .saturday],
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("no more than 2 future sessions") })
    }

    func testAcceptsEmptyAIPlanWhenNoSelectedFutureTrainingDaysRemain() throws {
        let saturday = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 7, day: 4)))
        var response = CoachPlanResponse.balancedFixture()
        response.sessions = []

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 1,
                trainingDays: [.saturday],
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: saturday
        )

        XCTAssertEqual(result.status, .accepted)
        XCTAssertTrue(result.messages.isEmpty)
    }

    func testAcceptsAIPlanWithoutLocalMovementBalancePolicy() {
        let response = CoachPlanResponse(
            summary: "Too narrow",
            contextState: "building",
            safetyFlags: [],
            sessions: (1...4).map {
                CoachSessionResponse(
                    title: "Pull only \($0)",
                    dayOffset: $0,
                    focus: "pull",
                    plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume"),
                    purpose: "Only pull",
                    estimatedDurationMinutes: 20,
                    progressionRationale: "No balance",
                    safetyNotes: [],
                    loggingFieldsRequired: ["pullUps"],
                    exercises: [
                        CoachExerciseResponse(exercise: "pullUp", sets: 3, reps: 3, seconds: 0, restSeconds: 120, intensity: "Moderate", plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume")),
                        CoachExerciseResponse(exercise: "deadHang", sets: 2, reps: 0, seconds: 20, restSeconds: 60, intensity: "Support", plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume"))
                    ]
                )
            }
        )

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date()
        )

        XCTAssertEqual(result.status, .accepted)
        XCTAssertTrue(result.messages.isEmpty)
    }

    func testRejectsAllLightAIPlanWithoutSafetyFlags() {
        var response = CoachPlanResponse.balancedFixture()
        response.contextState = "building"
        response.sessions = response.sessions.map { session in
            var updated = session
            updated.plannedEffort = .effort(label: "light", targetRPE: 3, targetRIR: 6, stimulus: "technique")
            updated.exercises = updated.exercises.map { exercise in
                var updatedExercise = exercise
                updatedExercise.plannedEffort = .effort(label: "light", targetRPE: 3, targetRIR: 6, stimulus: "technique")
                return updatedExercise
            }
            return updated
        }

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date()
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("cannot be all light") })
    }

    func testRejectsUsefulGoalWorkBelowBaselineFloor() {
        let response = CoachPlanResponse.balancedFixture()

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 40, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date()
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("push-up goal work is below") })
    }

    func testRejectsStaticPlanAfterCleanFlatRecentPrescriptions() {
        let weekStart = Date(timeIntervalSince1970: 14 * 24 * 60 * 60)
        let result = CoachPlanValidator().validate(
            response: .balancedFixture(),
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart,
            plannedSessions: [
                previousCoachSession(scheduledDate: Date(timeIntervalSince1970: 0)),
                previousCoachSession(scheduledDate: Date(timeIntervalSince1970: 7 * 24 * 60 * 60))
            ],
            trainingLogs: [
                cleanCoachLog(completedAt: Date(timeIntervalSince1970: 6 * 24 * 60 * 60)),
                cleanCoachLog(completedAt: Date(timeIntervalSince1970: 13 * 24 * 60 * 60))
            ]
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("pull-up work repeats") })
        XCTAssertTrue(result.messages.contains { $0.contains("push-up work repeats") })
    }

    /// The athlete's complaint: a day asked for 10 push-ups, he did 38 and
    /// honestly rated it hard. Effort above the plan after clearly more work
    /// than planned is a sign he can do more, not a warning, so the flat
    /// prescription still has to progress.
    func testRejectsStaticPlanAfterHardRatedSessionsThatDidMoreThanPlanned() {
        let weekStart = Date(timeIntervalSince1970: 14 * 24 * 60 * 60)
        let sessions = [
            previousCoachSession(scheduledDate: Date(timeIntervalSince1970: 0)),
            previousCoachSession(scheduledDate: Date(timeIntervalSince1970: 7 * 24 * 60 * 60))
        ]
        // Each session planned 3 pull-ups and 10 push-ups at RPE 7; he did
        // the 3 pull-ups and 38 push-ups at RPE 9.
        let logs = sessions.map { deliveredCoachLog(for: $0, pullUps: 3, pushUps: 38, rpe: 9, plannedRPE: 7) }
        let result = CoachPlanValidator().validate(
            response: .balancedFixture(),
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart,
            plannedSessions: sessions,
            trainingLogs: logs
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("pull-up work repeats") })
        XCTAssertTrue(result.messages.contains { $0.contains("push-up work repeats") })
    }

    /// Effort above the plan on the plan's own numbers is still a warning:
    /// the flat prescription may stay.
    func testAcceptsStaticPlanAfterHardRatedSessionsOnThePlannedWork() {
        let weekStart = Date(timeIntervalSince1970: 14 * 24 * 60 * 60)
        let sessions = [
            previousCoachSession(scheduledDate: Date(timeIntervalSince1970: 0)),
            previousCoachSession(scheduledDate: Date(timeIntervalSince1970: 7 * 24 * 60 * 60))
        ]
        // Exactly the planned 3 pull-ups and 10 push-ups, two points harder
        // than planned.
        let logs = sessions.map { deliveredCoachLog(for: $0, pullUps: 3, pushUps: 10, rpe: 8, plannedRPE: 6) }
        let result = CoachPlanValidator().validate(
            response: .balancedFixture(),
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart,
            plannedSessions: sessions,
            trainingLogs: logs
        )

        XCTAssertFalse(result.messages.contains { $0.contains("work repeats") })
    }

    /// Did more than planned: a logged goal metric at least 2 reps (5 s on a
    /// plank) or 10% above the session's plan, and none below it. The plan is
    /// the session's highest target of that exercise, light work included,
    /// tests excluded. The proxy uses the same rule.
    func testDidMoreThanPlannedNeedsAClearMarginAndNoShortfall() {
        let planned = [
            CoachPlannedExercisePrescription(exercise: "pullUp", sets: 2, targetReps: 5, targetSeconds: 0, plannedEffortLabel: "light", plannedEffortStimulus: "technique"),
            CoachPlannedExercisePrescription(exercise: "pushUp", sets: 3, targetReps: 12, targetSeconds: 0, plannedEffortLabel: "medium", plannedEffortStimulus: "volume"),
            CoachPlannedExercisePrescription(exercise: "pushUp", sets: 2, targetReps: 20, targetSeconds: 0, plannedEffortLabel: "hard", plannedEffortStimulus: "strength"),
            CoachPlannedExercisePrescription(exercise: "plank", sets: 3, targetReps: 0, targetSeconds: 60, plannedEffortLabel: "medium", plannedEffortStimulus: "volume")
        ]
        // Only the metrics passed in are logged.
        func log(pullUps: Int? = nil, pushUps: Int? = nil, plankSeconds: Int? = nil) -> CoachLog {
            var coachLog = cleanCoachLog(completedAt: Date(timeIntervalSince1970: 0))
            coachLog.pullUps = pullUps ?? 0
            coachLog.pushUps = pushUps ?? 0
            coachLog.plankSeconds = plankSeconds ?? 0
            coachLog.loggedPullUps = pullUps != nil
            coachLog.loggedPushUps = pushUps != nil
            coachLog.loggedPlankSeconds = plankSeconds != nil
            return coachLog
        }

        // Push-ups: the plan is the session's highest target, the hard 20.
        XCTAssertTrue(log(pushUps: 22).didMoreThanPlanned(planned))
        XCTAssertFalse(log(pushUps: 21).didMoreThanPlanned(planned))
        // Light technique work is a plan too.
        XCTAssertTrue(log(pullUps: 7).didMoreThanPlanned(planned))
        // Plank: 10% of 60 s is more than 5 s.
        XCTAssertTrue(log(plankSeconds: 66).didMoreThanPlanned(planned))
        XCTAssertFalse(log(plankSeconds: 65).didMoreThanPlanned(planned))
        // Another metric on the plan is fine; one below it is not.
        XCTAssertTrue(log(pullUps: 5, pushUps: 38).didMoreThanPlanned(planned))
        XCTAssertFalse(log(pullUps: 4, pushUps: 38).didMoreThanPlanned(planned))
        // Nothing planned to compare with.
        XCTAssertFalse(log(pushUps: 38).didMoreThanPlanned([]))
        // A session that tests push-ups logs the test result, not extra work:
        // it is not compared with the back-off sets (as in the proxy).
        let testSession = [
            CoachPlannedExercisePrescription(exercise: "pushUp", sets: 1, targetReps: 40, targetSeconds: 0, plannedEffortLabel: "max_output", plannedEffortStimulus: "test"),
            CoachPlannedExercisePrescription(exercise: "pushUp", sets: 2, targetReps: 10, targetSeconds: 0, plannedEffortLabel: "light", plannedEffortStimulus: "technique")
        ]
        XCTAssertFalse(log(pushUps: 42).didMoreThanPlanned(testSession))
    }

    func testRejectsAIPlanWithInvalidTechnicalShape() {
        var response = CoachPlanResponse.balancedFixture()
        response.sessions[1].dayOffset = response.sessions[0].dayOffset
        response.sessions[2].loggingFieldsRequired = ["watts"]
        response.sessions[3].exercises[0] = CoachExerciseResponse(exercise: "plank", sets: 0, reps: -1, seconds: 30, restSeconds: 90, intensity: "Moderate")

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: Date()
        )

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("strictly increasing") })
        XCTAssertTrue(result.messages.contains { $0.contains("unknown logging field") })
        XCTAssertTrue(result.messages.contains { $0.contains("non-positive set count") })
        XCTAssertTrue(result.messages.contains { $0.contains("negative reps") })
    }

    func testAcceptedAIPlanConvertsToVisibleWeeklyPlan() {
        let weekStart = Date(timeIntervalSince1970: 0)
        let response = CoachPlanResponse.balancedFixture()

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart
        )
        let plan = response.weeklyPlan(weekStart: weekStart)

        XCTAssertEqual(result.status, .accepted)
        XCTAssertEqual(plan.sessions.count, 4)
        XCTAssertEqual(plan.sessions[2].date, Calendar.current.date(byAdding: .day, value: 5, to: Calendar.current.startOfDay(for: weekStart)))
        XCTAssertEqual(plan.sessions[0].estimatedDurationMinutes, 40)
        XCTAssertTrue(plan.sessions.allSatisfy { $0.summary.contains("AI:") })
    }

    func testLegacyHostedPlanWithoutPlannedEffortStillConverts() {
        let weekStart = Date(timeIntervalSince1970: 0)
        var response = CoachPlanResponse.balancedFixture()
        response.safetyFlags = ["insufficient_training_history"]
        response.sessions = response.sessions.map { session in
            var legacySession = session
            legacySession.plannedEffort = nil
            legacySession.exercises = legacySession.exercises.map { exercise in
                var legacyExercise = exercise
                legacyExercise.plannedEffort = nil
                return legacyExercise
            }
            return legacySession
        }

        let result = CoachPlanValidator().validate(
            response: response,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            ),
            weekStart: weekStart
        )
        let plan = response.weeklyPlan(weekStart: weekStart)

        XCTAssertEqual(result.status, .accepted)
        XCTAssertEqual(plan.sessions.first?.plannedEffort.label, .hard)
        XCTAssertEqual(plan.sessions.first?.blocks.first?.sets.first?.plannedEffort.label, .hard)
    }

    func testAcceptedAIPlanUsesRollingUpcomingWindow() throws {
        let calendar = Calendar.current
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 5, day: 22, hour: 13)))
        let windowStart = rollingPlanStart(date: now, calendar: calendar)
        let windowEnd = rollingPlanEnd(date: now, calendar: calendar)
        let plan = CoachPlanResponse.balancedFixture().weeklyPlan(weekStart: windowStart)

        XCTAssertEqual(plan.weekStart, windowStart)
        XCTAssertTrue(plan.sessions.allSatisfy { $0.date >= windowStart && $0.date < windowEnd })
    }

    func testMakeCoachRequestWithRaceGoalFillsRunningRequest() throws {
        let calendar = Calendar.current
        // 2026-06-08 is a Monday, so tuesday/thursday/saturday land on offsets 1/3/5.
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let raceDate = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 9, day: 19, hour: 14, minute: 30)))
        let profile = runningProfileFixture(runningDays: [.saturday, .tuesday, .thursday], longRunDay: .saturday)
        let raceGoal = RaceGoal(
            name: "Mozart 100",
            raceDate: raceDate,
            distanceKm: 104,
            elevationGainM: 5_000,
            baselineWeeklyKm: 42,
            longestRecentRunKm: 24
        )
        let runLogs = [
            RunLog(completedAt: weekStart.addingTimeInterval(-86_400), distanceKm: 12, movingSeconds: 4_200, elevationGainM: 180, averageHr: 151, rpe: 6),
            RunLog(completedAt: weekStart.addingTimeInterval(-3 * 86_400), distanceKm: 8, movingSeconds: 2_900, elevationGainM: 60),
            RunLog(completedAt: weekStart.addingTimeInterval(-2 * 86_400), distanceKm: 21, movingSeconds: 7_600, elevationGainM: 400)
        ]

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoal,
            runLogs: runLogs,
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.raceGoal.name, "Mozart 100")
        XCTAssertEqual(running.raceGoal.raceDate, calendar.startOfDay(for: raceDate))
        XCTAssertEqual(calendar.dateComponents([.year, .month, .day], from: running.raceGoal.raceDate), DateComponents(year: 2026, month: 9, day: 19))
        XCTAssertEqual(running.raceGoal.distanceKm, 104)
        XCTAssertEqual(running.raceGoal.elevationGainM, 5_000)
        XCTAssertEqual(running.baselineWeeklyKm, 42)
        XCTAssertEqual(running.longestRecentRunKm, 24)
        XCTAssertEqual(running.runningDays, ["tuesday", "thursday", "saturday"])
        XCTAssertEqual(running.runningDayOffsets, [1, 3, 5])
        XCTAssertEqual(running.longRunDay, "saturday")
        XCTAssertEqual(running.longRunDayOffset, 5)
        XCTAssertEqual(running.recentRuns.count, 3)
        XCTAssertEqual(running.recentRuns.map(\.distanceKm), [8, 21, 12])
        XCTAssertNil(running.recentRuns[0].averageHr)
        XCTAssertNil(running.recentRuns[0].rpe)
        XCTAssertNil(running.recentRuns[1].rpe)
        XCTAssertNil(running.recentRuns[1].feelScore, "Nobody rated this run")
        XCTAssertEqual(running.recentRuns[2].averageHr, 151)
        XCTAssertEqual(running.recentRuns[2].rpe, 6)
        XCTAssertNil(running.recentRuns[2].kind)
    }

    func testMakeCoachRequestSendsTheLapsOfAStructuredRunAndOnlyRealRatings() throws {
        let weekStart = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let laps = [
            RunLap(kind: "warmup", meters: 1_200, seconds: 470, averageHr: 134),
            RunLap(kind: "work", meters: 100, seconds: 22.6, averageHr: 156),
            RunLap(kind: "cooldown", meters: 1_100, seconds: 480, averageHr: 144)
        ]
        let oneBlock = [RunLap(kind: "work", meters: 8_000, seconds: 3_100, averageHr: 141)]
        let runLogs = [
            RunLog(completedAt: weekStart.addingTimeInterval(-4 * 86_400), distanceKm: 8, movingSeconds: 3_100, laps: oneBlock),
            RunLog(completedAt: weekStart.addingTimeInterval(-3 * 86_400), distanceKm: 6, movingSeconds: 2_300, feelScore: 2),
            RunLog(completedAt: weekStart.addingTimeInterval(-2 * 86_400), distanceKm: 5, movingSeconds: 1_900, feelScore: 3),
            RunLog(completedAt: weekStart.addingTimeInterval(-86_400), distanceKm: 3.5, movingSeconds: 1_400, rpe: 8, feelScore: 3, laps: laps)
        ]

        let request = makeCoachRequest(
            profile: runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday),
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: runLogs,
            weekStart: weekStart
        )

        let runs = try XCTUnwrap(request.running).recentRuns
        XCTAssertEqual(runs.map(\.laps), [nil, nil, nil, laps], "A run in one block says no more than its own totals")
        XCTAssertEqual(runs.map(\.feelScore), [nil, 2, nil, 3])
        XCTAssertEqual(runs.map(\.rpe), [nil, nil, nil, 8])
    }

    /// Two runs on one day: only the app knows which planned run each one was.
    /// The watch names easy running, strides and repetitions alike.
    func testMakeCoachRequestSendsLapsOnlyForRunsWithRepetitions() throws {
        let weekStart = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let day = weekStart.addingTimeInterval(-2 * 86_400)
        let sessions = [RunKind.easy, .intervals].map { kind in
            WorkoutSession(
                scheduledDate: day, title: kind.title, weekIndex: 0, focus: .mixed, status: .completed, summary: "",
                discipline: .running, runKind: kind, plannedDistanceKm: 5, runTargetType: .pace, runTargetLow: 250, runTargetHigh: 270
            )
        }
        let laps = [
            RunLap(kind: "work", meters: 3_000, seconds: 1_200, averageHr: 138),
            RunLap(kind: "work", meters: 100, seconds: 22, averageHr: 150),
            RunLap(kind: "recover", meters: 120, seconds: 60, averageHr: 144)
        ]
        let runLogs = [
            RunLog(sessionId: sessions[0].id, completedAt: day.addingTimeInterval(8 * 3_600), distanceKm: 5, movingSeconds: 1_900, laps: laps),
            RunLog(sessionId: sessions[1].id, completedAt: day.addingTimeInterval(18 * 3_600), distanceKm: 5, movingSeconds: 1_800, laps: laps),
            RunLog(completedAt: day.addingTimeInterval(20 * 3_600), distanceKm: 4, movingSeconds: 1_500, laps: laps)
        ]

        let request = makeCoachRequest(
            profile: runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday),
            modelID: "gpt-5-mini",
            logs: [],
            sessions: sessions,
            raceGoal: raceGoalFixture(),
            runLogs: runLogs,
            weekStart: weekStart
        )

        let runs = try XCTUnwrap(request.running).recentRuns
        // An easy run with strides, repetitions, and a workout outside the plan.
        XCTAssertEqual(runs.map(\.laps), [nil, laps, laps])
        XCTAssertEqual(runs.map(\.plannedTarget), [nil, CoachPlannedRunTarget(type: "pace", low: 250, high: 270), nil])
    }

    func testMakeCoachRequestDeduplicatesGarminActivityIdsForRecentRuns() throws {
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        let runDate = weekStart.addingTimeInterval(-86_400)
        let matchedSession = WorkoutSession(
            scheduledDate: runDate,
            title: "Easy run",
            weekIndex: 1,
            focus: .mixed,
            status: .completed,
            summary: "Completed from Garmin.",
            discipline: .running
        )
        let duplicateStandalone = RunLog(
            sessionId: RunLog.unattachedSessionId,
            completedAt: runDate,
            distanceKm: 35,
            movingSeconds: 12_600,
            garminActivityId: "garmin-35k",
            source: .garmin
        )
        let matchedLog = RunLog(
            sessionId: matchedSession.id,
            completedAt: runDate,
            distanceKm: 35,
            movingSeconds: 12_600,
            averageHr: 142,
            garminActivityId: "garmin-35k",
            source: .garmin
        )

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [matchedSession],
            raceGoal: raceGoalFixture(),
            runLogs: [duplicateStandalone, matchedLog],
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.recentRuns.count, 1)
        XCTAssertEqual(running.recentRuns.first?.distanceKm, 35)
        XCTAssertEqual(running.recentRuns.first?.averageHr, 142)
    }

    func testMakeCoachRequestSendsTheLastTenWeeksOfRuns() throws {
        // Ten weeks lets the proxy see a few full plan-block weeks and their
        // 4-week averages when it decides on a planned recovery week. (This
        // replaced the old 30-run cap, which covered only ~6 weeks at 5 runs a week.)
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        let runLogs = (1...100).map {
            RunLog(completedAt: weekStart.addingTimeInterval(-Double($0) * 86_400), distanceKm: Double($0), movingSeconds: 3_600)
        }

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: runLogs.shuffled(),
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.recentRuns.count, 70)
        XCTAssertEqual(running.recentRuns.first?.distanceKm, 70)
        XCTAssertEqual(running.recentRuns.last?.distanceKm, 1)

        let doubles = (1...140).map {
            RunLog(completedAt: weekStart.addingTimeInterval(-Double($0) * 43_200), distanceKm: Double($0), movingSeconds: 1_800)
        }
        let capped = coachRecentRunLogs(from: doubles, weekStart: weekStart)
        XCTAssertEqual(capped.count, 90, "at most 90 runs")
        XCTAssertEqual(capped.last?.distanceKm, 1, "the most recent ones")
    }

    func testMakeCoachRequestSendsPlannedRunDetailsAndThePlanTime() throws {
        let calendar = Calendar.current
        let weekStart = calendar.startOfDay(for: Date())
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        let longRun = WorkoutSession(
            scheduledDate: weekStart.addingTimeInterval(2 * 86_400),
            title: "Long trail run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: long",
            estimatedDurationMinutes: 150,
            discipline: .running,
            runKind: .long,
            plannedDistanceKm: 24,
            plannedElevationM: 600,
            runTargetType: .hr,
            runTargetLow: 135,
            runTargetHigh: 148,
            runZone: "Zone 2"
        )
        let strength = WorkoutSession(
            scheduledDate: weekStart.addingTimeInterval(86_400),
            title: "Pull strength",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: pull"
        )
        let generatedAt = weekStart.addingTimeInterval(-22 * 3_600)

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [longRun, strength],
            raceGoal: raceGoalFixture(),
            weekStart: weekStart,
            currentPlanGeneratedAt: generatedAt
        )

        let run = try XCTUnwrap(request.plannedSessions.first { $0.title == "Long trail run" })
        XCTAssertEqual(run.discipline, "running")
        XCTAssertEqual(run.runKind, "long")
        XCTAssertEqual(run.distanceKm, 24)
        XCTAssertEqual(run.elevationMeters, 600)
        XCTAssertEqual(run.durationMinutes, 150)
        XCTAssertEqual(run.target, CoachPlannedRunTarget(type: "hr", low: 135, high: 148))
        XCTAssertEqual(run.zone, "Zone 2")
        let pull = try XCTUnwrap(request.plannedSessions.first { $0.title == "Pull strength" })
        XCTAssertNil(pull.discipline)
        XCTAssertNil(pull.runKind)
        XCTAssertNil(pull.distanceKm)
        XCTAssertNil(pull.target)
        XCTAssertEqual(request.currentPlanGeneratedAt, generatedAt)

        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder.coachEncoder.encode(request)) as? [String: Any])
        let sessions = try XCTUnwrap(json["plannedSessions"] as? [[String: Any]])
        let encodedPull = try XCTUnwrap(sessions.first { $0["title"] as? String == "Pull strength" })
        XCTAssertNil(encodedPull["runKind"], "strength sessions carry no run keys")
        XCTAssertNotNil(json["currentPlanGeneratedAt"])
        XCTAssertEqual(request.supportedExercises, ExerciseKind.allCases.map(\.rawValue), "the proxy plans only exercises this app can show")
        XCTAssertTrue(request.supportedExercises?.contains("negativePullUp") == true)
    }

    func testMakeCoachRequestCarriesElevationLossNilWhenZero() throws {
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        let runLogs = [
            RunLog(completedAt: weekStart.addingTimeInterval(-86_400), distanceKm: 14, movingSeconds: 5_400, elevationGainM: 420, elevationLossM: 410),
            RunLog(completedAt: weekStart.addingTimeInterval(-2 * 86_400), distanceKm: 6, movingSeconds: 2_100)
        ]

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: runLogs,
            weekStart: weekStart
        )

        let runs = try XCTUnwrap(request.running).recentRuns
        XCTAssertEqual(runs.last?.elevationLossM, 410)
        XCTAssertNil(runs.first?.elevationLossM)
    }

    func testMakeCoachRequestSendsThePlannedRunKindForLinkedRuns() throws {
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        let tempoSession = WorkoutSession(
            scheduledDate: weekStart.addingTimeInterval(-2 * 86_400),
            title: "Tempo blocks",
            weekIndex: 0,
            focus: .mixed,
            status: .completed,
            summary: "AI: tempo",
            discipline: .running,
            runKind: .tempo
        )
        let linked = RunLog(sessionId: tempoSession.id, completedAt: weekStart.addingTimeInterval(-2 * 86_400), distanceKm: 10, movingSeconds: 2_900)
        let unlinked = RunLog(sessionId: RunLog.unattachedSessionId, completedAt: weekStart.addingTimeInterval(-86_400), distanceKm: 8, movingSeconds: 2_880, source: .garmin)

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [tempoSession],
            raceGoal: raceGoalFixture(),
            runLogs: [linked, unlinked],
            weekStart: weekStart
        )

        let runs = try XCTUnwrap(request.running).recentRuns
        XCTAssertEqual(runs.map(\.kind), ["tempo", nil], "Too few peers to infer the unlinked run")
    }

    func testMakeCoachRequestInfersOnlyClearRunKindsFromTheAthletesOwnRuns() throws {
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        func run(_ daysAgo: Double, km: Double, secPerKm: Int, hr: Int, rpe: Int = 0) -> RunLog {
            RunLog(
                sessionId: RunLog.unattachedSessionId,
                completedAt: weekStart.addingTimeInterval(-daysAgo * 86_400),
                distanceKm: km,
                movingSeconds: Int(km) * secPerKm,
                elevationGainM: 60,
                averageHr: hr,
                rpe: rpe,
                source: .garmin
            )
        }
        let runLogs = [
            run(12, km: 8, secPerKm: 360, hr: 140),
            run(10, km: 10, secPerKm: 290, hr: 162),   // well above the median HR: tempo
            run(8, km: 8, secPerKm: 365, hr: 138),
            run(6, km: 24, secPerKm: 380, hr: 145),    // 24 km vs an 8-10 km median: long
            run(4, km: 8, secPerKm: 350, hr: 146),     // between the bands: unknown
            run(2, km: 9, secPerKm: 340, hr: 150, rpe: 3)  // athlete rated it easy
        ]

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: runLogs,
            weekStart: weekStart
        )

        let kinds = try XCTUnwrap(request.running).recentRuns.map(\.kind)
        XCTAssertEqual(kinds, ["easy", "tempo", "easy", "long", nil, "easy"])
    }

    func testMakeCoachRequestOmitsLongRunDayOffsetOutsidePlannableRange() throws {
        let calendar = Calendar.current
        // weekStart is a Monday, so monday maps to offset 0 and gets dropped everywhere.
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.monday, .wednesday], longRunDay: .monday)

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: [],
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.runningDays, ["monday", "wednesday"])
        XCTAssertEqual(running.runningDayOffsets, [2])
        XCTAssertEqual(running.longRunDay, "monday")
        XCTAssertNil(running.longRunDayOffset)
        XCTAssertTrue(running.recentRuns.isEmpty)
    }

    func testMakeCoachRequestWithEmptyRunningDaysStaysUnconstrained() throws {
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [], longRunDay: .saturday)

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: [],
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.runningDays, [])
        XCTAssertEqual(running.runningDayOffsets, [])
        XCTAssertNil(running.longRunDay)
        XCTAssertNil(running.longRunDayOffset)
    }

    func testMakeCoachRequestOmitsLongRunDayOutsideRunningDays() throws {
        let calendar = Calendar.current
        // 2026-06-08 is a Monday, so tuesday/saturday land on offsets 1/5.
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .sunday)

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: [],
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.runningDays, ["tuesday", "saturday"])
        XCTAssertEqual(running.runningDayOffsets, [1, 5])
        XCTAssertNil(running.longRunDay)
        XCTAssertNil(running.longRunDayOffset)
    }

    func testMakeCoachRequestWithoutRaceGoalLeavesRunningNil() throws {
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            weekStart: currentWeekStart()
        )

        XCTAssertNil(request.running)
        let data = try JSONEncoder.coachEncoder.encode(request)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertNil(object["running"])
    }

    func testRunningWeekValidatorRejectsInvalidTechnicalShape() {
        var week = RunningWeekResponse.ultraFixture()
        week.sessions[0].dayOffset = 0
        week.sessions[1].kind = "sprint"
        week.sessions[2].dayOffset = week.sessions[1].dayOffset
        week.sessions[2].target = RunTargetResponse(type: "pace", low: 420, high: 360)
        week.sessions[2].distanceKm = -2

        let result = RunningWeekValidator().validate(response: week, allowedDayOffsets: [])

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("day offset 0 is today") })
        XCTAssertTrue(result.messages.contains { $0.contains("unknown kind") })
        XCTAssertTrue(result.messages.contains { $0.contains("strictly increasing") })
        XCTAssertTrue(result.messages.contains { $0.contains("target range") })
        XCTAssertTrue(result.messages.contains { $0.contains("negative") })
    }

    func testRunningWeekValidatorRejectsRunsOutsideSelectedDays() {
        let week = RunningWeekResponse.ultraFixture()

        let result = RunningWeekValidator().validate(response: week, allowedDayOffsets: [1, 5])

        XCTAssertEqual(result.status, .rejected)
        XCTAssertTrue(result.messages.contains { $0.contains("non-running day") })
    }

    func testRunningWeekValidatorAcceptsValidWeekOnAllowedOffsets() {
        let week = RunningWeekResponse.ultraFixture()

        let result = RunningWeekValidator().validate(response: week, allowedDayOffsets: [1, 3, 5])

        XCTAssertEqual(result.status, .accepted)
        XCTAssertTrue(result.messages.isEmpty)
    }

    func testRunningWeekValidatorAcceptsValidWeekWithoutSelectedDays() {
        let week = RunningWeekResponse.ultraFixture()

        let result = RunningWeekValidator().validate(response: week, allowedDayOffsets: [])

        XCTAssertFalse(result.messages.contains { $0.contains("non-running day") })
        XCTAssertEqual(result.status, .accepted)
        XCTAssertTrue(result.messages.isEmpty)
    }

    func testCombinedWeekResponseDecodesProxyShape() throws {
        let json = """
        {
          "summary": "Running and strength stay coordinated.",
          "safetyFlags": ["hard_day_collision"],
          "runningWeek": {
            "summary": "Base week with one quality session.",
            "safetyFlags": [],
            "sessions": [
              {
                "title": "Easy aerobic run",
                "dayOffset": 1,
                "kind": "easy",
                "purpose": "Aerobic base without fatigue.",
                "distanceKm": 8.5,
                "durationMinutes": 55,
                "elevationMeters": 120,
                "target": { "type": "hr", "low": 130, "high": 145 },
                "zone": "Z2",
                "notes": ["Keep it conversational."]
              },
              {
                "title": "Hilly long run",
                "dayOffset": 5,
                "kind": "long",
                "purpose": "Time on feet with climbing.",
                "distanceKm": 22,
                "durationMinutes": 150,
                "elevationMeters": 800,
                "target": { "type": "pace", "low": 360, "high": 420 },
                "zone": "Z2",
                "notes": ["Hike the steep climbs."]
              }
            ]
          },
          "strengthWeek": {
            "summary": "Strength holds during the running build.",
            "contextState": "building",
            "safetyFlags": [],
            "sessions": [
              {
                "title": "Pull emphasis",
                "dayOffset": 2,
                "focus": "pull",
                "plannedEffort": { "label": "hard", "targetRPE": 7, "targetRIR": 3, "stimulus": "strength", "reason": "Build pull capacity." },
                "purpose": "Build strict pull-up capacity.",
                "estimatedDurationMinutes": 35,
                "progressionRationale": "Volume stays below the cap.",
                "safetyNotes": ["Stop before form breaks."],
                "loggingFieldsRequired": ["pullUps"],
                "exercises": [
                  {
                    "exercise": "pullUp",
                    "sets": 4,
                    "reps": 3,
                    "seconds": 0,
                    "restSeconds": 120,
                    "intensity": "Hard",
                    "plannedEffort": { "label": "hard", "targetRPE": 7, "targetRIR": 3, "stimulus": "strength", "reason": "Build pull capacity." }
                  }
                ]
              }
            ]
          }
        }
        """

        let combined = try JSONDecoder.coachDecoder.decode(CombinedWeekResponse.self, from: Data(json.utf8))

        XCTAssertEqual(combined.summary, "Running and strength stay coordinated.")
        XCTAssertEqual(combined.safetyFlags, ["hard_day_collision"])
        XCTAssertEqual(combined.runningWeek.summary, "Base week with one quality session.")
        XCTAssertEqual(combined.runningWeek.sessions.count, 2)
        XCTAssertEqual(combined.runningWeek.sessions[0].kind, "easy")
        XCTAssertEqual(combined.runningWeek.sessions[0].target, RunTargetResponse(type: "hr", low: 130, high: 145))
        XCTAssertEqual(combined.runningWeek.sessions[1].distanceKm, 22)
        XCTAssertEqual(combined.runningWeek.sessions[1].elevationMeters, 800)
        XCTAssertEqual(combined.runningWeek.sessions[1].notes, ["Hike the steep climbs."])
        XCTAssertEqual(combined.strengthWeek.contextState, "building")
        XCTAssertEqual(combined.strengthWeek.sessions.count, 1)
        XCTAssertEqual(combined.strengthWeek.sessions.first?.plannedEffort?.label, "hard")
        XCTAssertEqual(combined.strengthWeek.sessions.first?.exercises.first?.exercise, "pullUp")
    }

    func testCoachChatResponseDecodesFractionalSecondDatesAndTheQuickAnswerFlag() throws {
        // toISOString() output; plain `.iso8601` rejects the ".123" on iOS 17.
        let modelJSON = """
        {
          "answer": "Hold the plan today.",
          "evidence": ["Pain 4/10 on 21 Jun"],
          "followUpPrompts": ["How hard should it feel?", "Can I run tomorrow?"],
          "memorySummary": "",
          "contextState": "building",
          "answerKind": "today",
          "usedModel": true,
          "generatedAt": "2026-10-21T10:15:30.123Z"
        }
        """
        let model = try JSONDecoder.coachDecoder.decode(CoachChatResponse.self, from: Data(modelJSON.utf8))
        XCTAssertTrue(model.usedModel)
        XCTAssertEqual(model.followUpPrompts, ["How hard should it feel?", "Can I run tomorrow?"])
        XCTAssertEqual(model.generatedAt.timeIntervalSince1970, 1_792_577_730.123, accuracy: 0.001)

        let fallbackJSON = modelJSON
            .replacingOccurrences(of: "\"usedModel\": true", with: "\"usedModel\": false")
            .replacingOccurrences(of: "30.123Z", with: "30Z")
        let fallback = try JSONDecoder.coachDecoder.decode(CoachChatResponse.self, from: Data(fallbackJSON.utf8))
        XCTAssertFalse(fallback.usedModel)
        XCTAssertEqual(fallback.generatedAt.timeIntervalSince1970, 1_792_577_730, accuracy: 0.001)

        XCTAssertEqual(parseCoachDate("2026-10-21T12:15:30+02:00")?.timeIntervalSince1970, 1_792_577_730)
        XCTAssertNil(parseCoachDate("21 October 2026"))
    }

    func testGarminStatusResponseDecodesProxyShape() throws {
        let degradedJSON = """
        { "ok": false, "userId": "user-1", "loggedIn": true, "state": "connected", "connectedEmail": "runner@example.com", "lastError": "Garmin service timed out." }
        """

        let degraded = try JSONDecoder.coachDecoder.decode(GarminStatusResponse.self, from: Data(degradedJSON.utf8))

        XCTAssertFalse(degraded.ok)
        XCTAssertEqual(degraded.userId, "user-1")
        XCTAssertTrue(degraded.loggedIn)
        XCTAssertEqual(degraded.state, .connected)
        XCTAssertEqual(degraded.connectedEmail, "runner@example.com")
        XCTAssertEqual(degraded.lastError, "Garmin service timed out.")

        let healthyJSON = """
        { "ok": true, "loggedIn": false, "state": "mfa_required", "connectedEmail": null, "lastError": null }
        """

        let healthy = try JSONDecoder.coachDecoder.decode(GarminStatusResponse.self, from: Data(healthyJSON.utf8))

        XCTAssertTrue(healthy.ok)
        XCTAssertFalse(healthy.loggedIn)
        XCTAssertEqual(healthy.state, .mfaRequired)
        XCTAssertEqual(healthy.displayState.text, "MFA needed")
        XCTAssertNil(healthy.lastError)
    }

    func testGarminActivityDecodesTheRatingAndLaps() throws {
        let json = """
        {
          "garminActivityId": "1", "startTime": "2026-06-08 07:01:33", "activityType": "running", "distanceKm": 3.5,
          "movingSeconds": 1400, "elevationGainM": 5, "elevationLossM": 5, "averageHr": 149, "averagePaceSecPerKm": 400,
          "name": "Sprints", "rpe": 8, "feel": 3,
          "laps": [
            { "kind": "warmup", "meters": 1200, "seconds": 470.0, "averageHr": 134 },
            { "kind": "work", "meters": 100, "seconds": 22.6, "averageHr": 0 }
          ]
        }
        """

        let activity = try JSONDecoder.coachDecoder.decode(GarminActivityResponse.self, from: Data(json.utf8))

        XCTAssertEqual(activity.rpe, 8)
        XCTAssertEqual(activity.feel, 3)
        XCTAssertEqual(activity.laps, [
            RunLap(kind: "warmup", meters: 1_200, seconds: 470, averageHr: 134),
            RunLap(kind: "work", meters: 100, seconds: 22.6, averageHr: 0)
        ])
    }

    func testGarminSnapshotResponseDecodesProxyShape() throws {
        let json = """
        {
          "status": { "ok": true, "loggedIn": true, "lastError": null },
          "wellness": [
            {
              "date": "2026-06-08",
              "sleepScore": 82,
              "sleepSeconds": 27360,
              "hrvStatus": "BALANCED",
              "hrvMs": 52,
              "bodyBattery": 71,
              "trainingReadiness": 64,
              "restingHr": 47
            }
          ],
          "activities": [
            {
              "garminActivityId": "19519498613",
              "startTime": "2026-06-08 07:01:33",
              "activityType": "trail_running",
              "distanceKm": 12.03,
              "movingSeconds": 4480,
              "elevationGainM": 156,
              "elevationLossM": 142,
              "averageHr": 148,
              "averagePaceSecPerKm": 374,
              "name": "Utrecht Hardlopen"
            }
          ]
        }
        """

        let snapshot = try JSONDecoder.coachDecoder.decode(GarminSnapshotResponse.self, from: Data(json.utf8))

        XCTAssertTrue(snapshot.status.ok)
        XCTAssertTrue(snapshot.status.loggedIn)
        XCTAssertNil(snapshot.status.lastError)
        XCTAssertEqual(snapshot.wellness.count, 1)
        let day = try XCTUnwrap(snapshot.wellness.first)
        XCTAssertEqual(day.date, "2026-06-08")
        XCTAssertEqual(day.sleepScore, 82)
        XCTAssertEqual(day.sleepSeconds, 27_360)
        XCTAssertEqual(day.hrvStatus, "BALANCED")
        XCTAssertEqual(day.hrvMs, 52)
        XCTAssertEqual(day.bodyBattery, 71)
        XCTAssertEqual(day.trainingReadiness, 64)
        XCTAssertEqual(day.restingHr, 47)
        XCTAssertEqual(snapshot.activities.count, 1)
        let activity = try XCTUnwrap(snapshot.activities.first)
        XCTAssertEqual(activity.garminActivityId, "19519498613")
        XCTAssertEqual(activity.startTime, "2026-06-08 07:01:33")
        XCTAssertEqual(activity.activityType, "trail_running")
        XCTAssertEqual(activity.distanceKm, 12.03)
        XCTAssertEqual(activity.movingSeconds, 4_480)
        XCTAssertEqual(activity.elevationGainM, 156)
        XCTAssertEqual(activity.elevationLossM, 142)
        XCTAssertEqual(activity.averageHr, 148)
        XCTAssertEqual(activity.averagePaceSecPerKm, 374)
        XCTAssertNil(activity.rpe, "An unrated run has no rating")
        XCTAssertNil(activity.feel)
        XCTAssertNil(activity.laps)
        XCTAssertEqual(activity.name, "Utrecht Hardlopen")
    }

    func testGarminSnapshotResponseDecodesTruncatedWellness() throws {
        let json = """
        {
          "status": { "ok": false, "loggedIn": true, "lastError": "throttled" },
          "wellness": [],
          "activities": []
        }
        """

        let snapshot = try JSONDecoder.coachDecoder.decode(GarminSnapshotResponse.self, from: Data(json.utf8))

        XCTAssertFalse(snapshot.status.ok)
        XCTAssertEqual(snapshot.status.lastError, "throttled")
        XCTAssertTrue(snapshot.wellness.isEmpty)
        XCTAssertTrue(snapshot.activities.isEmpty)
    }

    func testGarminPushWorkoutsBuildsSidecarPayloadFromPlannedRunningSessions() throws {
        let calendar = Calendar.current
        let runDate = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 13, hour: 9)))
        let plannedRun = WorkoutSession(
            scheduledDate: runDate,
            title: "Hilly long run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Build durability on climbs.",
            estimatedDurationMinutes: 150,
            discipline: .running,
            runKind: .long,
            plannedDistanceKm: 22,
            plannedElevationM: 800,
            runTargetType: .pace,
            runTargetLow: 360,
            runTargetHigh: 390,
            runZone: "Z2"
        )
        let completedRun = WorkoutSession(
            scheduledDate: runDate,
            title: "Already done run",
            weekIndex: 0,
            focus: .mixed,
            status: .completed,
            summary: "AI: Done.",
            discipline: .running,
            runKind: .easy
        )
        let plannedStrength = WorkoutSession(
            scheduledDate: runDate,
            title: "Pull day",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Strength."
        )

        let workouts = garminPushWorkouts(from: [plannedStrength, completedRun, plannedRun])

        XCTAssertEqual(workouts.count, 1, "Only planned running sessions are pushable")
        let workout = try XCTUnwrap(workouts.first)
        XCTAssertEqual(workout.sessionId, plannedRun.id.uuidString)
        XCTAssertEqual(workout.title, "Hilly long run")
        XCTAssertEqual(workout.date, "2026-06-13", "The sidecar schedules by calendar date")
        XCTAssertEqual(workout.kind, "long")
        XCTAssertEqual(workout.distanceKm, 22)
        XCTAssertEqual(workout.durationMinutes, 150)
        XCTAssertEqual(workout.target, GarminPushTarget(type: "pace", low: 360, high: 390))
        XCTAssertEqual(workout.notes, "Z2")
    }

    func testGarminPushWorkoutsKeepsUnsetTargetEmptyForSidecar() throws {
        // build_workout treats an empty target type as no.target, so an unset
        // app-side target must stay empty instead of inventing a pace range.
        let zonelessEasyRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Easy shakeout",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Keep it light.",
            estimatedDurationMinutes: 30,
            discipline: .running,
            runKind: .easy
        )

        let workout = try XCTUnwrap(garminPushWorkouts(from: [zonelessEasyRun]).first)

        XCTAssertEqual(workout.target, GarminPushTarget(type: "", low: 0, high: 0))
        XCTAssertEqual(workout.notes, "")
    }

    func testGarminPushRequestEncodesSidecarContract() throws {
        let request = GarminPushRequest(workouts: [
            GarminPushWorkout(
                sessionId: "9E5B2C1A-0000-0000-0000-000000000001",
                title: "Tempo run",
                date: "2026-06-12",
                kind: "tempo",
                distanceKm: 8,
                durationMinutes: 45,
                target: GarminPushTarget(type: "hr", low: 150, high: 162),
                notes: "Z3"
            )
        ])

        let data = try JSONEncoder.coachEncoder.encode(request)
        let object = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let workouts = try XCTUnwrap(object["workouts"] as? [[String: Any]])
        let workout = try XCTUnwrap(workouts.first)

        XCTAssertEqual(workout["sessionId"] as? String, "9E5B2C1A-0000-0000-0000-000000000001")
        XCTAssertEqual(workout["title"] as? String, "Tempo run")
        XCTAssertEqual(workout["date"] as? String, "2026-06-12")
        XCTAssertEqual(workout["kind"] as? String, "tempo")
        XCTAssertEqual(workout["distanceKm"] as? Double, 8)
        XCTAssertEqual(workout["durationMinutes"] as? Int, 45)
        XCTAssertEqual(workout["notes"] as? String, "Z3")
        let target = try XCTUnwrap(workout["target"] as? [String: Any])
        XCTAssertEqual(target["type"] as? String, "hr")
        XCTAssertEqual(target["low"] as? Int, 150)
        XCTAssertEqual(target["high"] as? Int, 162)
    }

    func testGarminPushResponseDecodesProxyShape() throws {
        let json = """
        {
          "results": [
            { "sessionId": "A", "garminWorkoutId": "1290881234", "scheduled": true, "error": null },
            { "sessionId": "B", "garminWorkoutId": null, "scheduled": false, "error": "not logged in" }
          ]
        }
        """

        let response = try JSONDecoder.coachDecoder.decode(GarminPushResponse.self, from: Data(json.utf8))

        XCTAssertNil(response.error)
        XCTAssertEqual(response.results.count, 2)
        XCTAssertEqual(response.results[0].sessionId, "A")
        XCTAssertEqual(response.results[0].garminWorkoutId, "1290881234")
        XCTAssertTrue(response.results[0].scheduled)
        XCTAssertNil(response.results[0].error)
        XCTAssertNil(response.results[1].garminWorkoutId)
        XCTAssertFalse(response.results[1].scheduled)
        XCTAssertEqual(response.results[1].error, "not logged in")

        let degradedJSON = """
        { "results": [], "error": "Garmin service is not reachable." }
        """

        let degraded = try JSONDecoder.coachDecoder.decode(GarminPushResponse.self, from: Data(degradedJSON.utf8))

        XCTAssertTrue(degraded.results.isEmpty)
        XCTAssertEqual(degraded.error, "Garmin service is not reachable.")
    }

    func testApplyGarminPushResultsStampsOnlyScheduledMatches() {
        let scheduledRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Tempo run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Quality.",
            discipline: .running,
            runKind: .tempo
        )
        let failedRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Easy run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Recovery.",
            discipline: .running,
            runKind: .easy
        )
        let stampDate = Date(timeIntervalSince1970: 1_750_000_000)
        let results = [
            GarminPushResultItem(sessionId: scheduledRun.id.uuidString, garminWorkoutId: "1290881234", scheduled: true, error: nil),
            GarminPushResultItem(sessionId: failedRun.id.uuidString, garminWorkoutId: nil, scheduled: false, error: "not logged in"),
            GarminPushResultItem(sessionId: UUID().uuidString, garminWorkoutId: "777", scheduled: true, error: nil)
        ]

        let applied = applyGarminPushResults(results, to: [scheduledRun, failedRun], at: stampDate)

        XCTAssertEqual(applied, 1, "Only the scheduled result with a matching session is applied")
        XCTAssertEqual(scheduledRun.garminWorkoutId, "1290881234")
        XCTAssertEqual(scheduledRun.pushedToGarminAt, stampDate)
        XCTAssertTrue(failedRun.garminWorkoutId.isEmpty, "Failed results must not stamp the session")
        XCTAssertNil(failedRun.pushedToGarminAt)
    }

    func testGarminSyncWorkoutsIncludesExistingGarminWorkoutIdForAdoption() throws {
        let runDate = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 6, day: 16, hour: 9)))
        let plannedRun = WorkoutSession(
            scheduledDate: runDate,
            title: "Steady run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Keep it smooth.",
            estimatedDurationMinutes: 50,
            discipline: .running,
            runKind: .easy,
            plannedDistanceKm: 8,
            garminWorkoutId: "existing-9001",
            pushedToGarminAt: Date(timeIntervalSince1970: 1_750_000_000)
        )

        let workout = try XCTUnwrap(garminSyncWorkouts(from: [plannedRun]).first)

        XCTAssertEqual(workout.sessionId, plannedRun.id.uuidString)
        XCTAssertEqual(workout.existingGarminWorkoutId, "existing-9001")
        XCTAssertEqual(workout.date, "2026-06-16")
    }

    func testGarminSyncResponseDecodesProxyShape() throws {
        let json = """
        {
          "userId": "user-1",
          "planRevisionId": "plan-1",
          "status": "blocked_on_delete",
          "message": "Replacing Garmin workouts after old ones are removed.",
          "workouts": [
            { "sessionId": "A", "status": "synced", "garminWorkoutId": "1290881234", "error": null, "pushedAt": "2026-06-13T09:30:00.000Z" },
            { "sessionId": "B", "status": "failed", "garminWorkoutId": null, "error": "not logged in", "pushedAt": null }
          ],
          "pendingDeleteCount": 1,
          "failedDeleteCount": 0,
          "nextRetryAt": null,
          "lastError": "Old Garmin workouts must be removed before replacements can be created."
        }
        """

        let response = try JSONDecoder.coachDecoder.decode(GarminSyncPlanResponse.self, from: Data(json.utf8))

        XCTAssertEqual(response.status, .blockedOnDelete)
        XCTAssertEqual(response.workouts.count, 2)
        XCTAssertEqual(response.workouts[0].status, .synced)
        XCTAssertEqual(response.workouts[1].status, .failed)
        XCTAssertEqual(response.pendingDeleteCount, 1)
    }

    func testApplyGarminSyncResultsStampsSyncedAndFailedStatuses() {
        let syncedRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Tempo run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Quality.",
            discipline: .running,
            runKind: .tempo
        )
        let failedRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Easy run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Recovery.",
            discipline: .running,
            runKind: .easy
        )
        let stampDate = Date(timeIntervalSince1970: 1_750_100_000)
        let results = [
            GarminSyncWorkoutStatus(
                sessionId: syncedRun.id.uuidString,
                status: .synced,
                garminWorkoutId: "1290881234",
                error: nil,
                pushedAt: "2026-06-13T09:30:00Z"
            ),
            GarminSyncWorkoutStatus(
                sessionId: failedRun.id.uuidString,
                status: .failed,
                garminWorkoutId: nil,
                error: "not logged in",
                pushedAt: nil
            )
        ]

        let applied = applyGarminSyncResults(results, to: [syncedRun, failedRun], at: stampDate)

        XCTAssertEqual(applied, 2)
        XCTAssertEqual(syncedRun.garminWorkoutId, "1290881234")
        XCTAssertEqual(syncedRun.garminSyncStatus, .synced)
        XCTAssertNotNil(syncedRun.pushedToGarminAt)
        XCTAssertEqual(failedRun.garminSyncStatus, .failed)
        XCTAssertEqual(failedRun.garminSyncError, "not logged in")
        XCTAssertTrue(failedRun.garminWorkoutId.isEmpty)
    }

    func testGarminDeleteResponseDecodesProxyShape() throws {
        let json = """
        {
          "results": [
            { "workoutId": "1290881234", "deleted": true, "error": null },
            { "workoutId": "1290889999", "deleted": false, "error": "API Error 500" }
          ]
        }
        """

        let response = try JSONDecoder.coachDecoder.decode(GarminDeleteResponse.self, from: Data(json.utf8))

        XCTAssertNil(response.error)
        XCTAssertEqual(response.results.count, 2)
        XCTAssertEqual(response.results[0].workoutId, "1290881234")
        XCTAssertTrue(response.results[0].deleted)
        XCTAssertNil(response.results[0].error)
        XCTAssertFalse(response.results[1].deleted)
        XCTAssertEqual(response.results[1].error, "API Error 500")

        let degradedJSON = """
        { "results": [], "error": "Garmin service timed out." }
        """

        let degraded = try JSONDecoder.coachDecoder.decode(GarminDeleteResponse.self, from: Data(degradedJSON.utf8))

        XCTAssertTrue(degraded.results.isEmpty)
        XCTAssertEqual(degraded.error, "Garmin service timed out.")
    }

    func testMakeCoachRequestMapsRunFeelScoreToCoachSummaries() throws {
        let calendar = Calendar.current
        let weekStart = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        let runLogs = [
            RunLog(completedAt: weekStart.addingTimeInterval(-2 * 86_400), distanceKm: 30, movingSeconds: 12_000, rpe: 9, feelScore: 1),
            RunLog(completedAt: weekStart.addingTimeInterval(-86_400), distanceKm: 6, movingSeconds: 2_400, feelScore: 0)
        ]

        let request = makeCoachRequest(
            profile: profile,
            modelID: "gpt-5-mini",
            logs: [],
            sessions: [],
            raceGoal: raceGoalFixture(),
            runLogs: runLogs,
            weekStart: weekStart
        )

        let running = try XCTUnwrap(request.running)
        XCTAssertEqual(running.recentRuns.count, 2)
        XCTAssertEqual(running.recentRuns[0].feelScore, 1, "A catastrophic run feel must reach the coach")
        XCTAssertNil(running.recentRuns[1].feelScore, "Unset feel (0) is omitted instead of sent as 0")
    }
}

private func coachVerdictFixture(sourceLogId: UUID?, createdAt: Date) -> CoachVerdict {
    CoachVerdict(
        createdAt: createdAt,
        sourceLogId: sourceLogId,
        headline: "Current",
        summary: "Summary",
        latestChange: "Latest change",
        recommendation: "Recommendation",
        shouldUpdatePlan: false,
        contextState: "building",
        safetyFlags: []
    )
}

private func previousCoachSession(scheduledDate: Date) -> CoachPlannedSession {
    CoachPlannedSession(
        id: UUID().uuidString,
        scheduledDate: scheduledDate,
        title: "Previous flat work",
        focus: "mixed",
        status: "completed",
        exercises: [
            CoachPlannedExercisePrescription(
                exercise: "pullUp",
                sets: 4,
                targetReps: 3,
                targetSeconds: 0,
                plannedEffortLabel: "hard",
                plannedEffortStimulus: "strength"
            ),
            CoachPlannedExercisePrescription(
                exercise: "pushUp",
                sets: 3,
                targetReps: 10,
                targetSeconds: 0,
                plannedEffortLabel: "medium",
                plannedEffortStimulus: "volume"
            )
        ]
    )
}

private func cleanCoachLog(completedAt: Date) -> CoachLog {
    CoachLog(
        id: UUID().uuidString,
        sessionId: UUID().uuidString,
        completedAt: completedAt,
        pullUps: 5,
        pushUps: 20,
        plankSeconds: 60,
        loggedPullUps: true,
        loggedPushUps: true,
        loggedPlankSeconds: true,
        rpe: 6,
        painLevel: 0,
        fatigueLevel: 5,
        notes: "",
        plannedRPE: 7,
        actualRPE: 6,
        rpeDelta: -1,
        rpeSummary: "RPE - Planned 7 | Actual 6",
        plannedEffortLabel: "hard",
        plannedEffortReason: "Clean build work."
    )
}

/// The log of `session` that evening: what the athlete did and how hard it
/// felt against the planned effort.
private func deliveredCoachLog(for session: CoachPlannedSession, pullUps: Int, pushUps: Int, rpe: Int, plannedRPE: Int) -> CoachLog {
    var log = cleanCoachLog(completedAt: session.scheduledDate.addingTimeInterval(18 * 60 * 60))
    log.sessionId = session.id
    log.pullUps = pullUps
    log.pushUps = pushUps
    log.loggedPlankSeconds = false
    log.rpe = rpe
    log.plannedRPE = plannedRPE
    log.actualRPE = rpe
    log.rpeDelta = rpe - plannedRPE
    log.rpeSummary = "RPE - Planned \(plannedRPE) | Actual \(rpe)"
    return log
}

private func runningProfileFixture(runningDays: Set<TrainingWeekday>, longRunDay: TrainingWeekday?) -> UserProfile {
    let profile = UserProfile(
        targetDate: Date(timeIntervalSince1970: 86_400),
        weeklySessions: 2,
        equipment: [.pullUpBar],
        baselinePullUps: 3,
        baselinePushUps: 15,
        baselinePlankSeconds: 45
    )
    profile.runningDays = runningDays
    profile.longRunDay = longRunDay
    return profile
}

/// Stands in for the coach server: keeps what the app sends and answers "no
/// new plan" (or an error status) a moment later.
private final class CoachServerStub: URLProtocol, @unchecked Sendable {
    static let endpoint = "http://127.0.0.1:9/generate-week-plan"
    nonisolated(unsafe) static var status = 200
    nonisolated(unsafe) static var requestBodies: [Data] = []
    static let nothingNew = Data(#"{"userId":"athlete","status":"skipped","action":"skipped","message":"No new plan.","generated":false}"#.utf8)
    nonisolated(unsafe) static var answer = nothingNew

    override class func canInit(with request: URLRequest) -> Bool { request.url?.port == 9 }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        if request.url?.path == "/health" {
            let health = Data(#"{"ok":true,"coachMode":"mock","hasApiKey":false,"defaultModel":"mock"}"#.utf8)
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: health)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        Self.requestBodies.append(request.httpBodyStream.map(Self.data(from:)) ?? request.httpBody ?? Data())
        let answer = Self.answer
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.2) { [self] in
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: Self.status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: answer)
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {}

    private static func data(from stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4_096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 {
            data.append(buffer, count: count)
        }
        return data
    }
}

private func raceGoalFixture() -> RaceGoal {
    RaceGoal(
        name: "Mozart 100",
        raceDate: Date(timeIntervalSince1970: 1_789_776_000),
        distanceKm: 104,
        elevationGainM: 5_000,
        baselineWeeklyKm: 42,
        longestRecentRunKm: 24
    )
}

extension RunningWeekResponse {
    static func ultraFixture() -> RunningWeekResponse {
        RunningWeekResponse(
            summary: "Base week with one quality session.",
            safetyFlags: [],
            sessions: [
                .runFixture(title: "Easy aerobic run", dayOffset: 1, kind: "easy"),
                .runFixture(title: "Hill strides", dayOffset: 3, kind: "hills"),
                .runFixture(title: "Hilly long run", dayOffset: 5, kind: "long")
            ]
        )
    }
}

extension RunSessionResponse {
    static func runFixture(title: String, dayOffset: Int, kind: String) -> RunSessionResponse {
        RunSessionResponse(
            title: title,
            dayOffset: dayOffset,
            kind: kind,
            purpose: "Build aerobic capacity toward the race.",
            distanceKm: 10,
            durationMinutes: 60,
            elevationMeters: 150,
            target: RunTargetResponse(type: "hr", low: 130, high: 148),
            zone: "Z2",
            notes: ["Keep it conversational."]
        )
    }
}

extension CoachPlanResponse {
    static func balancedFixture() -> CoachPlanResponse {
        CoachPlanResponse(
            summary: "Balanced AI week",
            contextState: "building",
            safetyFlags: [],
            sessions: [
                mixedFixture(title: "Full-body base", dayOffset: 1),
                CoachSessionResponse(
                    title: "Pull emphasis",
                    dayOffset: 3,
                    focus: "pull",
                    plannedEffort: .effort(label: "hard", targetRPE: 7, targetRIR: 3, stimulus: "strength"),
                    purpose: "Build strict pull-up capacity with core support.",
                    estimatedDurationMinutes: 35,
                    progressionRationale: "Pull volume stays below the strict cap.",
                    safetyNotes: ["Stop before form breaks."],
                    loggingFieldsRequired: ["pullUps", "plankSeconds"],
                    exercises: [
                        CoachExerciseResponse(exercise: "pullUp", sets: 4, reps: 3, seconds: 0, restSeconds: 120, intensity: "Hard", plannedEffort: .effort(label: "hard", targetRPE: 7, targetRIR: 3, stimulus: "strength")),
                        CoachExerciseResponse(exercise: "plank", sets: 3, reps: 0, seconds: 30, restSeconds: 75, intensity: "Medium", plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume"))
                    ]
                ),
                mixedFixture(title: "Full-body practice", dayOffset: 5),
                CoachSessionResponse(
                    title: "Core and push support",
                    dayOffset: 6,
                    focus: "core",
                    plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume"),
                    purpose: "Keep trunk endurance moving while adding light push support.",
                    estimatedDurationMinutes: 30,
                    progressionRationale: "Core work is submaximal and supported by easy push volume.",
                    safetyNotes: ["Keep breathing steady."],
                    loggingFieldsRequired: ["pushUps", "plankSeconds"],
                    exercises: [
                        CoachExerciseResponse(exercise: "plank", sets: 4, reps: 0, seconds: 30, restSeconds: 90, intensity: "Medium", plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume")),
                        CoachExerciseResponse(exercise: "pushUp", sets: 3, reps: 8, seconds: 0, restSeconds: 75, intensity: "Light", plannedEffort: .effort(label: "light", targetRPE: 4, targetRIR: 5, stimulus: "technique"))
                    ]
                )
            ]
        )
    }

    static func mixedFixture(title: String, dayOffset: Int) -> CoachSessionResponse {
        CoachSessionResponse(
            title: title,
            dayOffset: dayOffset,
            focus: "mixed",
            plannedEffort: .effort(label: "hard", targetRPE: 7, targetRIR: 3, stimulus: "volume"),
            purpose: "Train pull, push, and core without chasing failure.",
            estimatedDurationMinutes: 40,
            progressionRationale: "All goal movements stay below current working caps.",
            safetyNotes: ["Leave clean reps in reserve."],
            loggingFieldsRequired: ["pullUps", "pushUps", "plankSeconds"],
            exercises: [
                CoachExerciseResponse(exercise: "pullUp", sets: 3, reps: 3, seconds: 0, restSeconds: 120, intensity: "Hard", plannedEffort: .effort(label: "hard", targetRPE: 7, targetRIR: 3, stimulus: "strength")),
                CoachExerciseResponse(exercise: "pushUp", sets: 3, reps: 10, seconds: 0, restSeconds: 90, intensity: "Medium", plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume")),
                CoachExerciseResponse(exercise: "plank", sets: 3, reps: 0, seconds: 30, restSeconds: 75, intensity: "Medium", plannedEffort: .effort(label: "medium", targetRPE: 6, targetRIR: 4, stimulus: "volume"))
            ]
        )
    }
}

private extension CoachPlannedEffortResponse {
    static func effort(label: String, targetRPE: Int, targetRIR: Int, stimulus: String) -> CoachPlannedEffortResponse {
        CoachPlannedEffortResponse(
            label: label,
            targetRPE: targetRPE,
            targetRIR: targetRIR,
            stimulus: stimulus,
            reason: "\(label) \(stimulus) work"
        )
    }
}

// MARK: - Bug audit 2026-10 regressions

extension CoachValidationTests {
    /// D0: the proxy must know which dates are locked so it never deletes
    /// today's watch workout just because today's run is not resent.
    func testGarminSyncPlanRequestLocksTodayAndOnlySendsFutureRuns() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "Europe/Amsterdam"))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 13, hour: 7)))
        let today = calendar.startOfDay(for: now)
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: today))
        let todayRun = WorkoutSession(scheduledDate: today, title: "Today", weekIndex: 0, focus: .mixed, summary: "AI: x", discipline: .running, runKind: .easy, plannedDistanceKm: 8)
        let futureRun = WorkoutSession(scheduledDate: tomorrow, title: "Tomorrow", weekIndex: 0, focus: .mixed, summary: "AI: x", discipline: .running, runKind: .long, plannedDistanceKm: 20)

        let request = makeGarminSyncPlanRequest(
            userId: "user-1",
            planRevisionId: "rev-1",
            staleWorkoutIds: ["old-1"],
            sessions: [todayRun, futureRun],
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(request.lockedThroughDate, "2026-06-13")
        XCTAssertEqual(request.workouts.map(\.sessionId), [futureRun.id.uuidString])
        XCTAssertEqual(request.staleWorkoutIds, ["old-1"])
        let json = try XCTUnwrap(String(data: try JSONEncoder.coachEncoder.encode(request), encoding: .utf8))
        XCTAssertTrue(json.contains("\"lockedThroughDate\":\"2026-06-13\""))
    }

    /// S15/S4: the proxy needs the athlete's zone for "today" and "due".
    @MainActor
    func testCoachPlanRequestEncodesAthleteTimeZone() throws {
        let profile = UserProfile(targetDate: Date(), weeklySessions: 3, equipment: [.pullUpBar], baselinePullUps: 5, baselinePushUps: 20, baselinePlankSeconds: 60)
        let request = makeCoachRequest(
            profile: profile,
            modelID: CoachModelCatalog.defaultModelID,
            logs: [],
            sessions: [],
            timeZone: try XCTUnwrap(TimeZone(identifier: "Europe/Amsterdam"))
        )
        XCTAssertEqual(request.timeZone, "Europe/Amsterdam")
    }

    func testCoachModelCatalogDefaultsToGpt61SolAndMigratesStoredSelectionOnce() throws {
        XCTAssertEqual(CoachModelCatalog.defaultModelID, "gpt-6.3-astra")
        XCTAssertEqual(CoachModelCatalog.defaultModelIDs.first, "gpt-6.3-astra")

        let defaults = try XCTUnwrap(UserDefaults(suiteName: "lockin-model-migration-\(UUID().uuidString)"))
        defaults.set("gpt-5.5", forKey: CoachModelCatalog.selectedModelKey)
        CoachModelCatalog.migrateStoredSelection(defaults: defaults)
        XCTAssertEqual(defaults.string(forKey: CoachModelCatalog.selectedModelKey), "gpt-6.3-astra")

        defaults.set("gpt-5-mini", forKey: CoachModelCatalog.selectedModelKey)
        CoachModelCatalog.migrateStoredSelection(defaults: defaults)
        XCTAssertEqual(defaults.string(forKey: CoachModelCatalog.selectedModelKey), "gpt-5-mini", "A later manual pick is kept")
    }

    /// W6: a server plan that ignores the athlete's days is not saved.
    @MainActor
    func testGeneratedPlanStructureMustRespectSelectedDays() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let monday = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let plan = AutoPlanGeneratedPlan(
            planRevisionId: "rev",
            generatedAt: "2026-06-08T01:30:00Z",
            localDate: "2026-06-08",
            weekStart: monday,
            source: .nightly,
            summary: "",
            strengthWeek: nil,
            runningWeek: nil,
            combinedWeek: CombinedWeekResponse(
                summary: "",
                safetyFlags: [],
                runningWeek: .ultraFixture(),
                strengthWeek: .balancedFixture()
            )
        )

        let matching = UserProfile(targetDate: Date(), weeklySessions: 4, trainingDays: [.tuesday, .thursday, .saturday, .sunday], equipment: [.pullUpBar], baselinePullUps: 5, baselinePushUps: 20, baselinePlankSeconds: 60)
        matching.runningDays = [.tuesday, .thursday, .saturday]
        XCTAssertEqual(validateGeneratedPlanStructure(plan, profile: matching, calendar: calendar).status, .accepted)

        let restDays = UserProfile(targetDate: Date(), weeklySessions: 3, trainingDays: [.monday, .wednesday, .friday], equipment: [.pullUpBar], baselinePullUps: 5, baselinePushUps: 20, baselinePlankSeconds: 60)
        restDays.runningDays = [.tuesday, .thursday, .saturday]
        XCTAssertEqual(validateGeneratedPlanStructure(plan, profile: restDays, calendar: calendar).status, .rejected)

        let mondayRunner = UserProfile(targetDate: Date(), weeklySessions: 4, trainingDays: [.tuesday, .thursday, .saturday, .sunday], equipment: [.pullUpBar], baselinePullUps: 5, baselinePushUps: 20, baselinePlankSeconds: 60)
        mondayRunner.runningDays = [.monday]
        XCTAssertEqual(
            validateGeneratedPlanStructure(plan, profile: mondayRunner, calendar: calendar).status,
            .rejected,
            "Selected running days with no day left this week allow zero runs, not any day"
        )
    }

    /// W8: stale watch workout ids survive an overlapping sync.
    func testGarminStaleWorkoutQueueKeepsIdsUntilSent() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "lockin-stale-queue-\(UUID().uuidString)"))
        let queue = GarminStaleWorkoutQueue(defaults: defaults)
        queue.enqueue(["a", "b"])
        queue.enqueue(["b", "c"])
        XCTAssertEqual(queue.pending, ["a", "b", "c"])
        queue.remove(["a", "b"])
        XCTAssertEqual(GarminStaleWorkoutQueue(defaults: defaults).pending, ["c"])
    }

    /// W5: a failed coach-read refresh is retried later.
    func testCoachReadRefreshIsDueWhenRetryFlagIsSet() {
        let verdict = coachVerdictFixture(sourceLogId: nil, createdAt: Date())
        XCTAssertTrue(coachReadRefreshIsDue(retryFlag: true, latestLog: nil, latestConfirmedRun: nil, latestSnapshot: nil, latestVerdict: verdict))
        XCTAssertFalse(coachReadRefreshIsDue(retryFlag: false, latestLog: nil, latestConfirmedRun: nil, latestSnapshot: nil, latestVerdict: verdict))
    }

    /// W2: background Garmin sync no longer waits for the Profile screen.
    /// After a push without an answer the app has no ids to clean up: only an
    /// empty plan tells the proxy that the runs are gone.
    func testAPlanWithoutRunsIsSentToTheWatchToo() async throws {
        let revisionKey = "garminLastSyncedPlanRevisionId"
        let revision = UserDefaults.standard.string(forKey: revisionKey)
        URLProtocol.registerClass(WatchSyncStub.self)
        defer {
            URLProtocol.unregisterClass(WatchSyncStub.self)
            UserDefaults.standard.set(revision, forKey: revisionKey)
        }
        let container = try ModelContainerFactory.make(inMemory: true)

        let message = await GarminSyncCoordinator.syncPlannedRuns(
            endpoint: "http://127.0.0.1:\(WatchSyncStub.port)/generate-week-plan", userId: "user", planRevisionId: "plan", stalePushedIds: [], in: container.mainContext
        )

        XCTAssertEqual(WatchSyncStub.paths, ["/garmin/sync-plan"])
        XCTAssertEqual(message, "No future runs need Garmin.")
    }

    func testGarminSyncAttemptThrottle() {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let t = now.timeIntervalSince1970
        XCTAssertTrue(shouldAttemptGarminSync(now: now, lastSuccessAt: 0, lastAttemptAt: 0))
        XCTAssertFalse(shouldAttemptGarminSync(now: now, lastSuccessAt: t - 10 * 60, lastAttemptAt: t - 10 * 60))
        XCTAssertFalse(shouldAttemptGarminSync(now: now, lastSuccessAt: 0, lastAttemptAt: t - 5 * 60), "Failed attempts back off")
        XCTAssertTrue(shouldAttemptGarminSync(now: now, lastSuccessAt: t - 31 * 60, lastAttemptAt: t - 31 * 60))
    }

    /// X1: rule-based records are not the latest AI plan.
    func testLatestAIPlanIgnoresRulePlans() {
        let ai = CoachPlan(weekStart: Date(), summary: "AI", source: .ai, validationStatus: .accepted, generatedAt: Date(timeIntervalSince1970: 100))
        let rules = CoachPlan(weekStart: Date(), summary: "Deload", source: .rules, validationStatus: .clamped, generatedAt: Date(timeIntervalSince1970: 200))
        XCTAssertEqual(latestAIPlan(from: [rules, ai])?.id, ai.id)
    }

    /// W3: the logged RPE starts at the planned RPE, not a hardcoded 7.
    func testInitialLoggedRPEStartsAtPlannedRPE() {
        let light = WorkoutSession(scheduledDate: Date(), title: "Easy", weekIndex: 0, focus: .recovery, summary: "AI: x", plannedEffort: .light())
        let unplanned = WorkoutSession(scheduledDate: Date(), title: "Legacy", weekIndex: 0, focus: .mixed, summary: "AI: x")
        XCTAssertEqual(initialLoggedRPE(for: light), 3)
        XCTAssertEqual(initialLoggedRPE(for: unplanned), 7)
    }

    /// W10: a fresh profile gets one forced first plan, never a forced plan
    /// on every foreground when that first plan is empty or fails.
    func testAutoPlanForcesFirstPlanOncePerProfile() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "lockin-first-plan-\(UUID().uuidString)"))
        XCTAssertTrue(FirstPlanRequest.shouldForce(profileId: "p1", sessionCount: 0, defaults: defaults))
        FirstPlanRequest.markRequested(profileId: "p1", defaults: defaults)
        XCTAssertFalse(FirstPlanRequest.shouldForce(profileId: "p1", sessionCount: 0, defaults: defaults))
        XCTAssertTrue(FirstPlanRequest.shouldForce(profileId: "p2", sessionCount: 0, defaults: defaults), "A new profile after a reset gets its own first plan")
        XCTAssertFalse(FirstPlanRequest.shouldForce(profileId: "p3", sessionCount: 2, defaults: defaults))
    }

    /// W7: a schedule-change replan is retried when it never reached the
    /// proxy, but not when the proxy answered (no forced-replan loop).
    func testPlanRefreshRetriesOnlyWhenTheProxyWasNotReached() {
        XCTAssertTrue(PlanRefreshRequest.shouldRetry(after: AutoPlanTriggerOutcome(message: "offline", appliedNewPlan: false, reachedProxy: false)))
        XCTAssertFalse(PlanRefreshRequest.shouldRetry(after: AutoPlanTriggerOutcome(message: "skipped", appliedNewPlan: false, reachedProxy: true)))
        XCTAssertFalse(PlanRefreshRequest.shouldRetry(after: AutoPlanTriggerOutcome(message: "done", appliedNewPlan: true, reachedProxy: true)))
    }

    /// Garmin often answers while the app is still sending the training from
    /// before it. The server has to end up with the newest.
    @MainActor
    func testNewTrainingIsSentAfterTheRequestThatIsStillRunning() async throws {
        let app = try coachServerFixture(status: 200)
        let older = try makeCoachRequestFromStore(profile: app.profile, modelID: "gpt-5-mini", in: app.context)
        let running = Task {
            await AutoPlanCoordinator.trigger(endpoint: CoachServerStub.endpoint, source: .appActive, reason: "App opened.", request: older, profile: app.profile, in: app.context)
        }
        for _ in 0..<100 where !AutoPlanCoordinator.isTriggering { await Task.yield() }
        app.context.insert(RunLog(completedAt: Date().addingTimeInterval(-2 * 86_400), distanceKm: 5, movingSeconds: 1_900, rpe: 8))

        await AutoPlanCoordinator.sendNewTraining(endpoint: CoachServerStub.endpoint, profile: app.profile, modelID: "gpt-5-mini", in: app.context)

        _ = await running.value
        let sent = try CoachServerStub.requestBodies.map { try JSONDecoder.coachDecoder.decode(AutoPlanTriggerRequest.self, from: $0) }
        XCTAssertEqual(sent.map { $0.request.running?.recentRuns.map(\.rpe) }, [[], [8]])
    }

    /// The athlete can erase everything while new training waits for its turn.
    @MainActor
    func testNewTrainingIsNotSentForAProfileThatIsGone() async throws {
        let app = try coachServerFixture(status: 200)
        let older = try makeCoachRequestFromStore(profile: app.profile, modelID: "gpt-5-mini", in: app.context)
        let running = Task {
            await AutoPlanCoordinator.trigger(endpoint: CoachServerStub.endpoint, source: .appActive, reason: "App opened.", request: older, profile: app.profile, in: app.context)
        }
        for _ in 0..<100 where !AutoPlanCoordinator.isTriggering { await Task.yield() }
        let waiting = Task {
            await AutoPlanCoordinator.sendNewTraining(endpoint: CoachServerStub.endpoint, profile: app.profile, modelID: "gpt-5-mini", in: app.context)
        }
        await Task.yield()
        try wipeAllData(in: app.context)
        try app.context.save()

        _ = await running.value
        await waiting.value

        XCTAssertEqual(CoachServerStub.requestBodies.count, 1)
    }

    @MainActor
    func testNewTrainingThatDidNotArriveIsSentAgainAtTheNextOpen() async throws {
        let app = try coachServerFixture(status: 503)
        let lastSync = UserDefaults.standard.double(forKey: AutoPlanCoordinator.lastContextSyncKey)
        addTeardownBlock { UserDefaults.standard.set(lastSync, forKey: AutoPlanCoordinator.lastContextSyncKey) }
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: AutoPlanCoordinator.lastContextSyncKey)

        await AutoPlanCoordinator.sendNewTraining(endpoint: CoachServerStub.endpoint, profile: app.profile, modelID: "gpt-5-mini", in: app.context)

        XCTAssertEqual(CoachServerStub.requestBodies.count, 1)
        XCTAssertEqual(UserDefaults.standard.double(forKey: AutoPlanCoordinator.lastContextSyncKey), 0)
    }

    /// When the new plan did not reach the server, it still has the one from
    /// before it, and at night it makes one more of those.
    @MainActor
    func testAPlanFromBeforeTheNewPlanDoesNotComeBack() async throws {
        let app = try coachServerFixture(status: 200)
        app.profile.trainingDays = trainingDaysOfTheAnswer()
        app.profile.runningDays = []
        app.profile.planBlockStartedAt = Date().addingTimeInterval(-6 * 86_400)
        let old = app.profile.planBlockId
        try startNewPlan(with: PlanInputs(), profile: app.profile, in: app.context)
        app.context.insert(raceGoalFixture())
        app.profile.trainingDays = trainingDaysOfTheAnswer()
        try app.context.save()
        let started = app.profile.planBlockStartedAt

        try answerWithPlan("before, from an app that sent no id", madeAt: started.addingTimeInterval(-60), of: nil, for: app.profile)
        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        try answerWithPlan("the night after it", madeAt: started.addingTimeInterval(3_600), of: old, for: app.profile)
        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        XCTAssertEqual(try app.context.fetchCount(FetchDescriptor<WorkoutSession>()), 0)
        XCTAssertNil(app.profile.season, "It was written on the same day, for the goals of before")

        try answerWithPlan("after", madeAt: started.addingTimeInterval(60), for: app.profile)
        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        XCTAssertEqual(try app.context.fetchCount(FetchDescriptor<WorkoutSession>()), 7)
        XCTAssertNotNil(app.profile.season)
    }

    /// Other days, or a new plan, that the server has yet to hear about: what it has is out of date.
    @MainActor
    func testThePlanOnTheServerWaitsForAChangeItDoesNotKnow() async throws {
        let app = try coachServerFixture(status: 200)
        app.profile.trainingDays = trainingDaysOfTheAnswer()
        app.profile.runningDays = []
        try answerWithPlan("from an app that sent no id", madeAt: Date().addingTimeInterval(3_600), of: nil, for: app.profile)

        PlanRefreshRequest.mark()
        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        XCTAssertEqual(try app.context.fetchCount(FetchDescriptor<WorkoutSession>()), 0)
        XCTAssertTrue(PlanRefreshRequest.consume(), "It still has to be asked for")

        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        XCTAssertEqual(try app.context.fetchCount(FetchDescriptor<WorkoutSession>()), 7)
    }

    /// The app asked for it just before the athlete started a new plan.
    @MainActor
    func testAPlanThatWasOnItsWayForThePlanBeforeIsLeftOut() async throws {
        let app = try coachServerFixture(status: 200)
        app.profile.trainingDays = trainingDaysOfTheAnswer()
        app.profile.runningDays = []
        app.profile.planBlockStartedAt = Date().addingTimeInterval(-6 * 86_400)
        try answerWithPlan("on its way", madeAt: Date(), for: app.profile)
        let request = try makeCoachRequestFromStore(profile: app.profile, modelID: "gpt-5-mini", in: app.context)
        let running = Task {
            await AutoPlanCoordinator.trigger(endpoint: CoachServerStub.endpoint, source: .appActive, reason: "App opened.", request: request, profile: app.profile, in: app.context)
        }
        for _ in 0..<500 where CoachServerStub.requestBodies.isEmpty { try await Task.sleep(for: .milliseconds(2)) }

        // The days are still free, so only its plan block tells them apart.
        app.profile.planBlockStartedAt = Date()

        let outcome = await running.value
        XCTAssertTrue(outcome.reachedProxy)
        XCTAssertFalse(outcome.appliedNewPlan)
        XCTAssertEqual(try app.context.fetchCount(FetchDescriptor<WorkoutSession>()), 0)
        XCTAssertNil(app.profile.season)
    }

    /// A plan on days that are not free is skipped, and its half year with it.
    /// It never comes in by halves later on.
    @MainActor
    func testAPlanThatDoesNotFitLeavesTheHalfYearAlone() async throws {
        let app = try coachServerFixture(status: 200)
        app.profile.trainingDays = trainingDaysOfTheAnswer()
        app.profile.runningDays = []
        let started = app.profile.planBlockStartedAt
        try answerWithPlan("fits", madeAt: started.addingTimeInterval(60), for: app.profile, summary: "Runs first.")
        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        XCTAssertEqual(app.profile.season?.outline.summary, "Runs first.")

        // Today is the only free day now, and a plan never holds today.
        app.profile.trainingDays = try [XCTUnwrap(TrainingWeekday.allCases.first {
            TrainingWeekday.dayOffsets(for: [$0], weeklySessions: 1, weekStart: rollingPlanStart()).first == 0
        })]
        try answerWithPlan("does not fit", madeAt: started.addingTimeInterval(120), for: app.profile, summary: "Pull-ups first.")
        for attempt in ["the first time", "when it is here already"] {
            _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
            XCTAssertEqual(app.profile.season?.outline.summary, "Runs first.", attempt)
        }

        func workouts() throws -> Set<UUID> { Set(try app.context.fetch(FetchDescriptor<WorkoutSession>()).map(\.id)) }
        let before = try workouts()
        app.profile.trainingDays = trainingDaysOfTheAnswer()
        _ = await AutoPlanCoordinator.applyLatestServerPlan(endpoint: CoachServerStub.endpoint, profile: app.profile, in: app.context)
        XCTAssertEqual(app.profile.season?.outline.summary, "Pull-ups first.", "Its days are free again")
        XCTAssertTrue(try workouts().isDisjoint(with: before))
    }

    /// The days its strength is on, whatever day it is today. All seven would
    /// not do: the app trains six days a week at most and leaves Sunday out.
    private func trainingDaysOfTheAnswer(on day: Date = rollingPlanStart()) -> Set<TrainingWeekday> {
        let offsets = CoachPlanResponse.balancedFixture().sessions.map(\.dayOffset)
        return Set(TrainingWeekday.allCases.filter { offsets.contains(TrainingWeekday.dayOffsets(for: [$0], weeklySessions: 1, weekStart: day)[0]) })
    }

    /// The server has a combined week and a half year, made for this plan block or, without another one, for the profile's own.
    @MainActor
    private func answerWithPlan(_ revision: String, madeAt date: Date, for profile: UserProfile, summary: String = "") throws {
        try answerWithPlan(revision, madeAt: date, of: profile.planBlockId, for: profile, summary: summary)
    }

    @MainActor
    private func answerWithPlan(_ revision: String, madeAt date: Date, of planBlockId: String?, for profile: UserProfile, summary: String = "") throws {
        let iso = ISO8601DateFormatter()
        let start = Calendar.current.dateComponents([.year, .month, .day], from: profile.planBlockStartedAt)
        let open = SeasonOutline.Expectation(note: "")
        let outline = SeasonOutline(
            writtenOn: "2026-12-30", basis: .init(planStartedOn: String(format: "%04d-%02d-%02d", start.year!, start.month!, start.day!)), summary: summary, whatChanged: "",
            later: "", assumptions: [], expectations: .init(raceSeconds: open, pullUps: open, pushUps: open, plankSeconds: open), weeks: [], blocks: []
        )
        let status = AutoPlanStatusResponse(
            userId: profile.id.uuidString, status: .generated, message: "Plan ready.", timeZone: "Europe/Amsterdam", planRevisionId: revision,
            generatedPlan: AutoPlanGeneratedPlan(
                planRevisionId: revision, planBlockId: planBlockId, generatedAt: iso.string(from: date), localDate: "2026-12-30", weekStart: rollingPlanStart(),
                source: .nightly, summary: "",
                combinedWeek: CombinedWeekResponse(summary: "", safetyFlags: [], runningWeek: .ultraFixture(), strengthWeek: .balancedFixture()),
                seasonOutline: outline
            )
        )
        // The answer to a question for a plan says two things more.
        var answer = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder.coachEncoder.encode(status)) as? [String: Any])
        answer["action"] = "generate"
        answer["generated"] = true
        CoachServerStub.answer = try JSONSerialization.data(withJSONObject: answer)
    }

    @MainActor
    private func coachServerFixture(status: Int) throws -> (profile: UserProfile, context: ModelContext) {
        CoachServerStub.status = status
        CoachServerStub.requestBodies = []
        CoachServerStub.answer = CoachServerStub.nothingNew
        URLProtocol.registerClass(CoachServerStub.self)
        let container = try ModelContainerFactory.make(inMemory: true)
        // The screen tests on the same simulator can have left one behind.
        let changeIsPending = PlanRefreshRequest.consume()
        addTeardownBlock {
            _ = PlanRefreshRequest.consume()
            if changeIsPending { PlanRefreshRequest.mark() }
            URLProtocol.unregisterClass(CoachServerStub.self)
            _ = container
        }
        let profile = runningProfileFixture(runningDays: [.tuesday, .saturday], longRunDay: .saturday)
        container.mainContext.insert(profile)
        container.mainContext.insert(raceGoalFixture())
        try container.mainContext.save()
        return (profile, container.mainContext)
    }

    /// A proxy error answer (e.g. a 422 or 500 from plan validation) counts as
    /// reached, so New plan shows the proxy's message and the app doesn't
    /// force a fresh generation on every open. Gateway errors and transport
    /// failures still count as not reached and are retried.
    func testProxyErrorAnswersCountAsReachedButGatewayErrorsDoNot() {
        let url = URL(string: "http://127.0.0.1:8787/plan/trigger")!
        XCTAssertTrue(AutoPlanTriggerOutcome.proxyAnswered(despite: CoachClientError.invalidStatus(422, "invalid week")))
        XCTAssertTrue(AutoPlanTriggerOutcome.proxyAnswered(despite: CoachClientError.invalidStatus(500, nil)))
        XCTAssertTrue(AutoPlanTriggerOutcome.proxyAnswered(despite: CoachClientError.validationFailed(["bad"])))
        XCTAssertFalse(AutoPlanTriggerOutcome.proxyAnswered(despite: CoachClientError.invalidStatus(502, nil)))
        XCTAssertFalse(AutoPlanTriggerOutcome.proxyAnswered(despite: CoachClientError.invalidStatus(503, nil)))
        XCTAssertFalse(AutoPlanTriggerOutcome.proxyAnswered(despite: CoachClientError.proxyUnavailable(url, URLError(.cannotConnectToHost))))
        XCTAssertFalse(AutoPlanTriggerOutcome.proxyAnswered(despite: URLError(.notConnectedToInternet)))
    }

    /// S5: when the proxy is locked with LOCKIN_APP_TOKEN, every call carries it.
    func testCoachClientSendsAppTokenWhenConfigured() throws {
        var client = try LocalCoachClient(endpointString: "https://lockin.elevenfactor.com/generate-week-plan")
        client.appToken = "secret-token"
        XCTAssertEqual(client.authorized(URLRequest(url: client.endpoint)).value(forHTTPHeaderField: "X-Lockin-App-Token"), "secret-token")
        client.appToken = nil
        XCTAssertNil(client.authorized(URLRequest(url: client.endpoint)).value(forHTTPHeaderField: "X-Lockin-App-Token"))
    }

    /// W7: a schedule change asks for one replan.
    func testPlanRefreshRequestIsConsumedOnce() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "lockin-plan-refresh-\(UUID().uuidString)"))
        XCTAssertFalse(PlanRefreshRequest.consume(defaults: defaults))
        PlanRefreshRequest.mark(defaults: defaults)
        XCTAssertTrue(PlanRefreshRequest.consume(defaults: defaults))
        XCTAssertFalse(PlanRefreshRequest.consume(defaults: defaults))
    }
}

/// Answers the watch sync without a server.
private final class WatchSyncStub: URLProtocol {
    static let port = 59_999
    nonisolated(unsafe) static var paths: [String] = []

    override class func canInit(with request: URLRequest) -> Bool { request.url?.port == port }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil) else { return }
        Self.paths.append(url.path)
        let body = #"{"userId":"user","status":"synced","message":"No future runs need Garmin.","workouts":[],"pendingDeleteCount":0,"failedDeleteCount":0}"#
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
