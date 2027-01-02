import Foundation
import SwiftData

/// Owns the planned-run Garmin sync flow. The proxy is the durable source of
/// truth for deletes, retries, and created Garmin IDs; the app submits its
/// desired future runs and caches the returned status on matching sessions.
@MainActor
enum GarminSyncCoordinator {
    static let watchRetryNote = "Runs are planned but not all on your watch yet. Retry from the Garmin row."

    private(set) static var isSyncing = false
    private static var needsResync = false
    private static let lastPlanRevisionKey = "garminLastSyncedPlanRevisionId"

    /// Sends the desired future running plan to the proxy. The proxy deletes
    /// stale workout ids first, creates only missing/replaced future runs, and
    /// keeps failed work durable for retry. Stale ids are queued on the device
    /// first, so a sync requested while another one runs is not lost: the
    /// running sync loops once more and sends them.
    static func syncPlannedRuns(
        endpoint: String,
        userId: String,
        planRevisionId: String,
        stalePushedIds: [String],
        in modelContext: ModelContext
    ) async -> String? {
        let staleQueue = GarminStaleWorkoutQueue()
        staleQueue.enqueue(stalePushedIds)
        UserDefaults.standard.set(planRevisionId, forKey: lastPlanRevisionKey)
        guard let client = try? LocalCoachClient(endpointString: endpoint) else { return watchRetryNote }
        guard !isSyncing else {
            needsResync = true
            return nil
        }

        isSyncing = true
        defer { isSyncing = false }

        var message: String?
        repeat {
            needsResync = false
            do {
                let staleIds = staleQueue.pending
                let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>(sortBy: [SortDescriptor(\.scheduledDate)]))
                let request = makeGarminSyncPlanRequest(
                    userId: userId,
                    planRevisionId: planRevisionId,
                    staleWorkoutIds: staleIds,
                    sessions: sessions
                )
                // Also without runs: the proxy may know of a workout the app has no id for.
                let response = try await client.syncGarminPlan(request)
                staleQueue.remove(staleIds)
                let refreshedSessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
                _ = applyGarminSyncResults(response.workouts, to: refreshedSessions)
                try modelContext.save()
                message = response.message
            } catch {
                markFutureRunsForSyncRetry(in: modelContext, error: error.localizedDescription)
                return watchRetryNote
            }
        } while needsResync
        return message
    }

    static func retryFailedSync(
        endpoint: String,
        userId: String,
        in modelContext: ModelContext
    ) async -> String {
        guard let client = try? LocalCoachClient(endpointString: endpoint) else { return watchRetryNote }
        guard !isSyncing else { return "Garmin sync is already running." }

        isSyncing = true
        let message: String
        do {
            let response = try await client.retryGarminSync(userId: userId)
            let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
            _ = applyGarminSyncResults(response.workouts, to: sessions)
            try modelContext.save()
            message = response.message
        } catch {
            message = error.localizedDescription
        }
        isSyncing = false

        // A plan applied while the retry ran, or stale ids still queued: push
        // the current plan now instead of waiting for the next replan.
        if needsResync || !GarminStaleWorkoutQueue().pending.isEmpty {
            let revision = UserDefaults.standard.string(forKey: lastPlanRevisionKey) ?? "retry"
            _ = await syncPlannedRuns(endpoint: endpoint, userId: userId, planRevisionId: revision, stalePushedIds: [], in: modelContext)
        }
        return message
    }

    private static func markFutureRunsForSyncRetry(in modelContext: ModelContext, error: String) {
        guard let sessions = try? futurePlannedRunsForGarmin(from: modelContext.fetch(FetchDescriptor<WorkoutSession>())) else { return }
        let now = Date()
        for session in sessions where session.garminSyncStatus != .synced {
            session.garminSyncStatus = .retrying
            session.garminSyncError = error
            session.garminSyncUpdatedAt = now
        }
        try? modelContext.save()
    }
}

/// Future planned runs are the proxy's desired state. Today's run is
/// excluded: it is locked during replans, so an existing watch workout stays
/// valid, and pushing a new one mid-day would land too late anyway. The
/// request's `lockedThroughDate` tells the proxy not to read today's missing
/// run as "deleted".
func futurePlannedRunsForGarmin(from sessions: [WorkoutSession], now: Date = Date(), calendar: Calendar = .current) -> [WorkoutSession] {
    let endOfToday = calendar.dateInterval(of: .day, for: now)?.end ?? now
    return sessions
        .filter { $0.discipline == .running && $0.status == .planned && $0.scheduledDate >= endOfToday }
        .sorted { $0.scheduledDate < $1.scheduledDate }
}

func makeGarminSyncPlanRequest(
    userId: String,
    planRevisionId: String,
    staleWorkoutIds: [String],
    sessions: [WorkoutSession],
    now: Date = Date(),
    calendar: Calendar = .current
) -> GarminSyncPlanRequest {
    GarminSyncPlanRequest(
        userId: userId,
        planRevisionId: planRevisionId,
        staleWorkoutIds: staleWorkoutIds,
        workouts: garminSyncWorkouts(from: futurePlannedRunsForGarmin(from: sessions, now: now, calendar: calendar), calendar: calendar),
        lockedThroughDate: calendar.text(of: now)
    )
}

/// Garmin workout ids that must be deleted from the watch, kept on the
/// device until a sync has sent them. Survives app restarts.
struct GarminStaleWorkoutQueue {
    static let key = "garminPendingStaleWorkoutIds"
    var defaults: UserDefaults = .standard

    var pending: [String] {
        defaults.stringArray(forKey: Self.key) ?? []
    }

    func enqueue(_ ids: [String]) {
        var updated = pending
        for id in ids where !id.isEmpty && !updated.contains(id) {
            updated.append(id)
        }
        defaults.set(updated, forKey: Self.key)
    }

    func remove(_ ids: [String]) {
        let sent = Set(ids)
        defaults.set(pending.filter { !sent.contains($0) }, forKey: Self.key)
    }
}

/// What a plan trigger did, for the screen that asked: the message to show
/// and whether a new plan actually landed on the device.
struct AutoPlanTriggerOutcome: Equatable {
    var message: String
    var appliedNewPlan: Bool
    /// False when the request never got an answer (offline, busy, bad URL).
    var reachedProxy: Bool = false

    /// True when the error is the coach proxy's own answer (an HTTP error
    /// status or a body without sense), so the screen shows the proxy's
    /// message instead of "offline" and the app doesn't re-ask on every open.
    /// Gateway errors (502-504) mean the proxy itself is down: not answered.
    static func proxyAnswered(despite error: Error) -> Bool {
        switch error as? CoachClientError {
        case .invalidStatus(let status, _)?:
            return ![502, 503, 504].contains(status)
        case .invalidResponse?:
            return true
        default:
            return false
        }
    }
}

/// A brand-new profile (no sessions at all) gets one forced first plan
/// instead of waiting for the nightly run. Only once per profile: if that
/// plan fails or is legitimately empty, later opens use the normal throttle
/// instead of forcing a new OpenAI generation every time.
enum FirstPlanRequest {
    private static func key(_ profileId: String) -> String { "firstPlanRequested.\(profileId)" }

    static func shouldForce(profileId: String, sessionCount: Int, defaults: UserDefaults = .standard) -> Bool {
        sessionCount == 0 && !defaults.bool(forKey: key(profileId))
    }

    static func markRequested(profileId: String, defaults: UserDefaults = .standard) {
        defaults.set(true, forKey: key(profileId))
    }
}

@MainActor
enum AutoPlanCoordinator {
    private(set) static var isTriggering = false
    static let busyMessage = "Planning is already running. Try again in a moment."
    /// When the app last sent the server its training (seconds since 1970).
    nonisolated static let lastContextSyncKey = "autoPlanLastContextSyncAt"

    static func trigger(
        endpoint: String,
        source: AutoPlanTriggerSource,
        reason: String,
        force: Bool = false,
        request: CoachPlanRequest,
        profile: UserProfile,
        in modelContext: ModelContext
    ) async -> AutoPlanTriggerOutcome {
        guard !isTriggering, !GarminSyncCoordinator.isSyncing else {
            return AutoPlanTriggerOutcome(message: busyMessage, appliedNewPlan: false)
        }
        let client: LocalCoachClient
        do {
            client = try LocalCoachClient(endpointString: endpoint)
        } catch {
            return AutoPlanTriggerOutcome(message: error.localizedDescription, appliedNewPlan: false)
        }

        isTriggering = true
        defer { isTriggering = false }

        var proxyAnswered = false
        do {
            let response = try await client.triggerAutoPlan(AutoPlanTriggerRequest(
                source: source,
                reason: reason,
                force: force,
                timeZone: TimeZone.current.identifier,
                request: request
            ))
            proxyAnswered = true
            if let generatedPlan = response.generatedPlan, response.generated {
                let result = try await apply(generatedPlan: generatedPlan, endpoint: endpoint, profile: profile, in: modelContext)
                return AutoPlanTriggerOutcome(message: result.message ?? response.message, appliedNewPlan: result.applied, reachedProxy: true)
            }
            return AutoPlanTriggerOutcome(message: response.message, appliedNewPlan: false, reachedProxy: true)
        } catch {
            return AutoPlanTriggerOutcome(
                message: error.localizedDescription,
                appliedNewPlan: false,
                reachedProxy: proxyAnswered || AutoPlanTriggerOutcome.proxyAnswered(despite: error)
            )
        }
    }

    /// Tonight's plan is made from the training the app last sent, so a run or
    /// a rating that just came in from Garmin goes out right away, or after the
    /// plan or watch sync that is still running. When that fails, the app sends
    /// it the next time it opens.
    static func sendNewTraining(
        endpoint: String,
        profile: UserProfile,
        modelID: String,
        in modelContext: ModelContext
    ) async {
        let profileId = profile.id
        while isTriggering || GarminSyncCoordinator.isSyncing {
            guard (try? await Task.sleep(for: .seconds(1))) != nil else { return }
        }
        // The athlete can have erased everything meanwhile.
        guard let profile = try? modelContext.fetch(FetchDescriptor<UserProfile>()).first(where: { $0.id == profileId }),
              let request = try? makeCoachRequestFromStore(profile: profile, modelID: modelID, in: modelContext) else { return }
        let outcome = await trigger(
            endpoint: endpoint,
            source: .appActive,
            reason: "Garmin sent new training.",
            request: request,
            profile: profile,
            in: modelContext
        )
        if !outcome.reachedProxy {
            UserDefaults.standard.set(0, forKey: lastContextSyncKey)
        }
    }

    static func applyLatestServerPlan(
        endpoint: String,
        profile: UserProfile,
        in modelContext: ModelContext
    ) async -> String? {
        guard !isTriggering, !GarminSyncCoordinator.isSyncing, !PlanRefreshRequest.isPending() else { return nil }
        guard let client = try? LocalCoachClient(endpointString: endpoint) else { return nil }

        isTriggering = true
        defer { isTriggering = false }

        do {
            let status = try await client.fetchAutoPlanStatus(userId: profile.id.uuidString)
            guard let generatedPlan = status.generatedPlan else { return status.message }
            // One without a plan block can only be told by its time.
            if generatedPlan.planBlockId == nil, let madeAt = parseCoachDate(generatedPlan.generatedAt), madeAt < profile.planBlockStartedAt { return status.message }
            let result = try await apply(generatedPlan: generatedPlan, endpoint: endpoint, profile: profile, in: modelContext)
            return result.message ?? status.message
        } catch {
            return nil
        }
    }

    private static func apply(
        generatedPlan: AutoPlanGeneratedPlan,
        endpoint: String,
        profile: UserProfile,
        in modelContext: ModelContext
    ) async throws -> (applied: Bool, message: String?) {
        // When "Start a new plan" did not get through, the server still has the
        // plan of before, with the old goals, and makes another one at night.
        guard generatedPlan.planBlockId ?? profile.planBlockId == profile.planBlockId else { return (false, nil) }
        guard shouldApply(planRevisionId: generatedPlan.planRevisionId, userId: profile.id.uuidString) else {
            // The app that took it in can have been too old to read its half year.
            profile.keepSeason(of: generatedPlan)
            try? modelContext.save()
            return (false, nil)
        }
        // The proxy validates too, but the device is the last gate before the
        // athlete's schedule changes: a plan on rest days or today is dropped.
        // It counts after all once its days are free again.
        let problems = structureProblems(in: generatedPlan, profile: profile)
        guard problems.isEmpty else {
            return (false, "Skipped a coach plan that did not fit your training days: " + problems.joined(separator: " "))
        }

        let combinedWeek = generatedPlan.combinedWeek
        guard var strengthWeek = combinedWeek?.strengthWeek ?? generatedPlan.strengthWeek else { return (false, nil) }
        if let combinedWeek {
            strengthWeek.summary = combinedWeek.safetyFlags.isEmpty
                ? combinedWeek.summary
                : combinedWeek.summary + " Watch: " + combinedWeek.safetyFlags.joined(separator: " ")
        }
        var stalePushedIds: [String] = []
        do {
            profile.keepSeason(of: generatedPlan)
            try persist(strengthWeek: strengthWeek, weekStart: generatedPlan.weekStart, in: modelContext)
            if let combinedWeek {
                stalePushedIds = try persist(runningWeek: combinedWeek.runningWeek, weekStart: generatedPlan.weekStart, in: modelContext)
            }
            try modelContext.save()
        } catch {
            modelContext.rollback()
            throw error
        }

        markApplied(planRevisionId: generatedPlan.planRevisionId, userId: profile.id.uuidString)
        await refreshWorkoutReminders(in: modelContext)
        _ = await GarminSyncCoordinator.syncPlannedRuns(
            endpoint: endpoint,
            userId: profile.id.uuidString,
            planRevisionId: generatedPlan.planRevisionId,
            stalePushedIds: stalePushedIds,
            in: modelContext
        )
        return (true, nil)
    }

    private static func shouldApply(planRevisionId: String, userId: String) -> Bool {
        UserDefaults.standard.string(forKey: appliedRevisionKey(userId: userId)) != planRevisionId
    }

    private static func markApplied(planRevisionId: String, userId: String) {
        UserDefaults.standard.set(planRevisionId, forKey: appliedRevisionKey(userId: userId))
    }

    private static func appliedRevisionKey(userId: String) -> String {
        "autoPlanLastAppliedRevision.\(userId)"
    }
}

/// What keeps a server plan from replacing the athlete's schedule; empty when
/// it fits. Strength goes on the chosen training days and runs on the chosen
/// running days (none chosen is any day), from tomorrow on, one a day at most,
/// and only with what this app knows. Whether the training is any good is the
/// proxy's job.
func structureProblems(in plan: AutoPlanGeneratedPlan, profile: UserProfile, calendar: Calendar = .current) -> [String] {
    var problems: [String] = []
    func check(_ name: String, dayOffsets: [Int], days: Set<TrainingWeekday>?) {
        let chosen = days.map { TrainingWeekday.dayOffsets(for: $0, weeklySessions: $0.count, weekStart: plan.weekStart, calendar: calendar) }
        for (index, offset) in dayOffsets.enumerated() {
            if !(1...6).contains(offset) || chosen?.contains(offset) == false {
                problems.append("\(name) \(index + 1) is not on one of your days.")
            }
            if index > 0, offset <= dayOffsets[index - 1] {
                problems.append("\(name) \(index + 1) does not come after the one before.")
            }
        }
    }

    let strength = (plan.combinedWeek?.strengthWeek ?? plan.strengthWeek)?.sessions ?? []
    check("Strength session", dayOffsets: strength.map(\.dayOffset), days: Set(TrainingWeekday.normalized(profile.trainingDays, weeklySessions: profile.weeklySessions)))
    for (index, session) in strength.enumerated() {
        if SessionFocus(rawValue: session.focus) == nil {
            problems.append("Strength session \(index + 1) has an unknown focus.")
        }
        for exercise in session.exercises {
            if ExerciseKind(rawValue: exercise.exercise) == nil {
                problems.append("Strength session \(index + 1) has an unknown exercise.")
            }
            if exercise.sets < 1 || exercise.reps < 0 || exercise.seconds < 0 || exercise.restSeconds < 0 {
                problems.append("Strength session \(index + 1) has an impossible number of sets, reps or seconds.")
            }
        }
    }

    let runs = plan.combinedWeek?.runningWeek.sessions ?? []
    check("Run", dayOffsets: runs.map(\.dayOffset), days: profile.runningDays.isEmpty ? nil : profile.runningDays)
    for (index, run) in runs.enumerated() {
        if RunKind(rawValue: run.kind) == nil {
            problems.append("Run \(index + 1) has an unknown kind.")
        }
        if run.target.low > run.target.high || run.distanceKm < 0 || run.durationMinutes < 0 || run.elevationMeters < 0 {
            problems.append("Run \(index + 1) has an impossible distance, time, climb or target.")
        }
    }
    return problems
}

struct CoachPlanRequest: Codable, Equatable {
    var userId: String
    var model: String
    var baseline: CoachBaseline
    var goals: CoachGoals
    var profileNotes: String
    var weekStart: Date
    var weeklySessions: Int
    var trainingDays: [String]
    var trainingDayOffsets: [Int]
    var equipment: [String]
    var targetDate: Date
    /// The last three months, and the sessions of two (`coachHistoryLogs`, `coachPlannedSessions`).
    var trainingLogs: [CoachLog]
    var plannedSessions: [CoachPlannedSession]
    /// Every test result, also the ones from before those months.
    var strengthResults: [StrengthResult] = []
    /// Local midnight of the day the current plan block began, so the proxy
    /// can tell which week of the block it plans.
    var planBlockStartedAt: Date? = nil
    /// Comes back with the plan (`UserProfile.planBlockId`).
    var planBlockId: String? = nil
    /// When the coach generated the plan whose future sessions are sent, so
    /// the proxy can tell what changed since then.
    var currentPlanGeneratedAt: Date? = nil
    var running: CoachRunningRequest? = nil
    /// IANA zone of the athlete, so the proxy can find "today" and "due"
    /// with local midnights (DST-safe).
    var timeZone: String? = nil
    /// Every exercise this app version can show and log. The proxy only
    /// plans these (a request without the list gets the original nine).
    var supportedExercises: [String]? = nil
}

struct CoachRunningGoal: Codable, Equatable {
    var name: String
    var raceDate: Date
    var distanceKm: Double
    var elevationGainM: Int
    /// Only for speed goals (10 km or shorter) with a known time.
    var goalSeconds: Int? = nil
    var currentSeconds: Int? = nil
    var currentMeasuredAt: Date? = nil
    /// Every timed 5K, the oldest first. The current time is only the latest.
    var timed5Ks: [CoachTimedFiveK]? = nil
}

struct CoachTimedFiveK: Codable, Equatable {
    var date: Date
    var seconds: Int
}

struct CoachRunSummary: Codable, Equatable {
    var completedAt: Date
    var distanceKm: Double
    var movingSeconds: Int
    var elevationGainM: Int
    var elevationLossM: Int? = nil
    var averageHr: Int?
    var rpe: Int?
    var feelScore: Int? = nil   // 1 very weak ... 5 very strong; nil when nobody rated it
    /// What the athlete wrote with the run, in their own words; nil when they wrote nothing.
    var notes: String? = nil
    /// The planned session's run kind when the run completed one, else a
    /// conservative inference (easy / tempo / long), else nil.
    var kind: String?
    /// The legs of a run with repetitions, as measured by the watch, and what
    /// its plan asked of them.
    var laps: [RunLap]? = nil
    var plannedTarget: CoachPlannedRunTarget? = nil
}

struct CoachRunningRequest: Codable, Equatable {
    var raceGoal: CoachRunningGoal
    var baselineWeeklyKm: Double
    var longestRecentRunKm: Double
    var runningDays: [String]
    var runningDayOffsets: [Int]
    var longRunDay: String?
    var longRunDayOffset: Int?
    var recentRuns: [CoachRunSummary]
}

enum CoachModelCatalog {
    static let defaultModelID = "gpt-6.3-astra"
    static let defaultModelIDs = [
        defaultModelID,
        "gpt-6.1-sol",
        "gpt-5.5",
        "gpt-5-mini"
    ]
    /// The @AppStorage key holding the athlete's model choice.
    static let selectedModelKey = "coachModelID"
    private static let migrationKey = "coachModelMigratedToDefault"

    /// Moves a stored model choice to the current default once per default
    /// change, so an app update switches the coach to the new model. A pick
    /// made after the migration is kept.
    static func migrateStoredSelection(defaults: UserDefaults = .standard) {
        guard defaults.string(forKey: migrationKey) != defaultModelID else { return }
        defaults.set(defaultModelID, forKey: selectedModelKey)
        defaults.set(defaultModelID, forKey: migrationKey)
    }

    static func normalized(_ modelID: String) -> String {
        let trimmed = modelID.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? defaultModelID : trimmed
    }

    static func mergedOptions(selectedModelID: String, fetchedModelIDs: [String]) -> [String] {
        var seen: Set<String> = []
        return ([normalized(selectedModelID)] + fetchedModelIDs + defaultModelIDs)
            .map(normalized)
            .filter { seen.insert($0).inserted }
    }
}

struct CoachModelsResponse: Codable, Equatable {
    var defaultModel: String
    var models: [String]
}

struct CoachBaseline: Codable, Equatable {
    var pullUps: Int
    var pushUps: Int
    var plankSeconds: Int
}

struct CoachGoals: Codable, Equatable {
    var pullUps: Int
    var pushUps: Int
    var plankSeconds: Int
}

struct CoachLog: Codable, Equatable {
    var id: String
    var sessionId: String
    var completedAt: Date
    var pullUps: Int
    var pushUps: Int
    var plankSeconds: Int
    var loggedPullUps: Bool
    var loggedPushUps: Bool
    var loggedPlankSeconds: Bool
    var rpe: Int
    var painLevel: Int
    var fatigueLevel: Int
    var notes: String
    var plannedRPE: Int? = nil
    var actualRPE: Int? = nil
    var rpeDelta: Int? = nil
    var rpeSummary: String? = nil
    var plannedEffortLabel: String? = nil
    var plannedEffortReason: String? = nil
}

struct CoachPlannedSession: Codable, Equatable {
    var id: String
    var scheduledDate: Date
    var title: String
    var focus: String
    var status: String
    var exercises: [CoachPlannedExercisePrescription] = []
    /// Planned runs only: what the planner prescribed, so the planners can
    /// keep the rest of the week and the chat can describe the run.
    var discipline: String? = nil
    var runKind: String? = nil
    var distanceKm: Double? = nil
    var elevationMeters: Int? = nil
    var durationMinutes: Int? = nil
    var target: CoachPlannedRunTarget? = nil
    var zone: String? = nil
    var steps: [RunStep]? = nil
}

struct CoachPlannedRunTarget: Codable, Equatable {
    var type: String
    var low: Int
    var high: Int
}

struct CoachPlannedExercisePrescription: Codable, Equatable {
    var exercise: String
    var sets: Int
    var targetReps: Int
    var targetSeconds: Int
    /// The rest between the sets; nil when none is planned.
    var restSeconds: Int? = nil
    var plannedEffortLabel: String?
    var plannedEffortStimulus: String?
}

struct CoachPlanResponse: Codable, Equatable {
    var summary: String
    var contextState: String
    var safetyFlags: [String]
    var sessions: [CoachSessionResponse]
}

struct RunTargetResponse: Codable, Equatable {
    var type: String   // "pace" | "hr" | "none" (the proxy dropped an implausible target: effort-based run)
    var low: Int
    var high: Int
}

struct RunSessionResponse: Codable, Equatable {
    var title: String
    var dayOffset: Int
    var kind: String
    var purpose: String
    var distanceKm: Double
    var durationMinutes: Int
    var elevationMeters: Int
    var target: RunTargetResponse
    var zone: String
    var notes: [String]
    /// Warm-up, repetitions and cool-down; absent for a run in one block.
    var steps: [RunStep]? = nil
}

struct RunningWeekResponse: Codable, Equatable {
    var summary: String
    var safetyFlags: [String]
    var sessions: [RunSessionResponse]
}

struct CombinedWeekResponse: Codable, Equatable {
    var summary: String
    var safetyFlags: [String]
    var runningWeek: RunningWeekResponse
    var strengthWeek: CoachPlanResponse
}

struct CoachVerdictResponse: Codable, Equatable {
    var headline: String
    var summary: String
    var latestChange: String
    var recommendation: String
    var runningRead: String?
    var strengthRead: String?
    var nextStep: String?
    var watchItems: [String]?
    var shouldUpdatePlan: Bool
    var contextState: String
    var safetyFlags: [String]
    var evaluation: CoachEvaluationResponse? = nil
    var snapshot: CoachSnapshotResponse? = nil
}

struct CoachEvaluationResponse: Codable, Equatable {
    var status: String
    var statusLabel: String
    var adherence: CoachAdherenceEvaluationResponse
    var readiness: CoachReadinessEvaluationResponse
    var progress: CoachProgressEvaluationResponse
    var planDecision: CoachPlanDecisionResponse
    var nextAction: String
}

struct CoachAdherenceEvaluationResponse: Codable, Equatable {
    var standardPct: Int
    var band: String
    var completedPct: Int?
    var dueSessions: Int
    var completedSessions: Int
    var partialSessions: Int
    var deloadSessions: Int
    var missedSessions: Int
    var futureSessionsExcluded: Int
    var rationale: String
}

struct CoachReadinessEvaluationResponse: Codable, Equatable {
    var state: String
    var painOrFatigueFlag: Bool
    var hrvGate: String?
    var trainingReadiness: Int?
    var riskFlags: [String]
    var rationale: String
}

struct CoachProgressEvaluationResponse: Codable, Equatable {
    var state: String
    var trendLabel: String
    var flatGoalMetrics: [String]
    var rationale: String
}

struct CoachPlanDecisionResponse: Codable, Equatable {
    var action: String
    var shouldUpdatePlan: Bool
    var rationale: String
}

struct CoachSnapshotResponse: Codable, Equatable {
    var version: Int
    var generatedAt: String
    var status: String
    var statusLabel: String
    var adherencePct: Int?
    var readinessState: String
    var planDecision: String
    var shouldUpdatePlan: Bool
    var nextAction: String
    var facts: [String]
}

struct CoachProxyHealthResponse: Codable, Equatable {
    var coachMode: String?
    var ok: Bool
    var hasApiKey: Bool
    var defaultModel: String

    var isOfflineCoach: Bool { ok && coachMode == "mock" && !hasApiKey }
}

struct CoachChatTurnRequest: Codable, Equatable {
    var role: String
    var text: String
    var createdAt: Date?
}

struct CoachChatRequest: Codable, Equatable {
    var request: CoachPlanRequest
    var messages: [CoachChatTurnRequest]
}

/// Keep in sync with `CoachChatResponse` in Proxy/src/coach/chat.ts.
struct CoachChatResponse: Codable, Equatable {
    var answer: String
    var evidence: [String]
    var followUpPrompts: [String]
    var memorySummary: String
    var contextState: String
    var answerKind: String
    /// False when the proxy fell back to its built-in quick answer.
    var usedModel: Bool
    var generatedAt: Date
}

struct GarminStatusResponse: Codable, Equatable {
    var ok: Bool
    var userId: String?
    var loggedIn: Bool
    var state: GarminConnectionState?
    var connectedEmail: String?
    var lastError: String?
}

enum GarminConnectionState: String, Codable, Equatable {
    case notConnected = "not_connected"
    case credentialsRequired = "credentials_required"
    case mfaRequired = "mfa_required"
    case connected
}

extension GarminStatusResponse {
    /// Shared status vocabulary for every Garmin row (Settings card, Coach
    /// sync row). Fetch failure (no response at all) is a view-level
    /// "Unreachable" — this only maps a response we actually received.
    var displayState: (text: String, isHealthy: Bool) {
        if loggedIn {
            return ok ? ("Connected", true) : ("Degraded", false)
        }
        if state == .mfaRequired {
            return ("MFA needed", false)
        }
        return ("Not connected", false)
    }
}

struct GarminConnectRequest: Codable, Equatable {
    var userId: String
    var email: String
    var password: String
    var mfaCode: String?
}

struct GarminWellnessDayResponse: Codable, Equatable {
    var date: String   // "2026-06-08" or full ISO; parsed during ingest
    var sleepScore: Int
    var sleepSeconds: Int
    var hrvStatus: String
    var hrvMs: Int
    var bodyBattery: Int
    var trainingReadiness: Int
    var restingHr: Int
    /// Metrics the sidecar failed to fetch for this day (their values are
    /// 0 placeholders). Missing on older proxies.
    var unavailableMetrics: [String]? = nil
}

struct GarminActivityResponse: Codable, Equatable {
    var garminActivityId: String
    var startTime: String   // Garmin local time "2026-06-08 07:01:33" or ISO
    var activityType: String
    var distanceKm: Double
    var movingSeconds: Int
    var elevationGainM: Int
    // Optional: older proxies omit it; descent drives downhill conditioning.
    var elevationLossM: Int? = nil
    var averageHr: Int
    var averagePaceSecPerKm: Int
    var name: String
    // Only when the athlete rated the run in Garmin: effort 1-10, feel 1-5.
    var rpe: Int? = nil
    var feel: Int? = nil
    /// Only for a structured workout.
    var laps: [RunLap]? = nil
}

struct GarminSnapshotResponse: Codable, Equatable {
    var status: GarminStatusResponse
    var wellness: [GarminWellnessDayResponse]
    var activities: [GarminActivityResponse]
}

struct GarminSyncTarget: Codable, Equatable {
    var type: String   // "pace" | "hr" | "" (sidecar maps unknown/empty to no target)
    var low: Int
    var high: Int
}

enum GarminPlanSyncStatus: String, Codable, Equatable {
    case idle
    case syncing
    case synced
    case retrying
    case failed
    case blockedOnDelete = "blocked_on_delete"
}

struct GarminSyncWorkout: Codable, Equatable {
    var sessionId: String
    var title: String
    var date: String
    var kind: String
    var distanceKm: Double
    var durationMinutes: Int
    var target: GarminSyncTarget
    var notes: String
    var existingGarminWorkoutId: String?
    var steps: [RunStep]? = nil
}

struct GarminSyncPlanRequest: Codable, Equatable {
    var userId: String
    var planRevisionId: String
    var staleWorkoutIds: [String]
    var workouts: [GarminSyncWorkout]
    /// The athlete's local today ("yyyy-MM-dd"). The proxy never deletes a
    /// synced workout dated on or before it just because it was not resent.
    var lockedThroughDate: String? = nil
}

struct GarminSyncWorkoutStatus: Codable, Equatable {
    var sessionId: String
    var status: GarminWorkoutSyncStatus
    var garminWorkoutId: String?
    var error: String?
    var pushedAt: String?
}

struct GarminSyncPlanResponse: Codable, Equatable {
    var userId: String
    var planRevisionId: String?
    var status: GarminPlanSyncStatus
    var message: String
    var workouts: [GarminSyncWorkoutStatus]
    var pendingDeleteCount: Int
    var failedDeleteCount: Int
    var nextRetryAt: String?
    var lastError: String?
}

enum AutoPlanTriggerSource: String, Codable, Equatable {
    case manual
    case postTraining = "post_training"
    case appActive = "app_active"
    case nightly
}

enum AutoPlanJobStatus: String, Codable, Equatable {
    case idle
    case queued
    case generating
    case generated
    case skipped
    case retrying
    case failed
}

struct AutoPlanTriggerRequest: Codable, Equatable {
    var source: AutoPlanTriggerSource
    var reason: String
    var force: Bool
    var timeZone: String
    var request: CoachPlanRequest
}

struct AutoPlanGeneratedPlan: Codable, Equatable {
    var planRevisionId: String
    /// The plan block of the request it was made from. Nil when an app without
    /// it asked.
    var planBlockId: String? = nil
    var generatedAt: String
    var localDate: String
    var weekStart: Date
    var source: AutoPlanTriggerSource
    var summary: String
    /// Strength with the runs around it, or strength alone without a running goal.
    var combinedWeek: CombinedWeekResponse?
    var strengthWeek: CoachPlanResponse?
    /// The half year above it. Nil without a running goal, or when the coach has none tonight.
    @IfReadable var seasonOutline: SeasonOutline? = nil
    @IfReadable var sketch: [SketchDay]? = nil
}

struct AutoPlanStatusResponse: Codable, Equatable {
    var userId: String
    var status: AutoPlanJobStatus
    var message: String
    var source: AutoPlanTriggerSource?
    var reason: String?
    var timeZone: String
    var lastTriggeredAt: String?
    var lastGeneratedAt: String?
    var nextNightlyRunAt: String?
    var nextRetryAt: String?
    var lastError: String?
    var planRevisionId: String?
    var generatedPlan: AutoPlanGeneratedPlan?
}

struct AutoPlanTriggerResponse: Codable, Equatable {
    var userId: String
    var status: AutoPlanJobStatus
    var action: String
    var message: String
    var source: AutoPlanTriggerSource?
    var lastGeneratedAt: String?
    var nextNightlyRunAt: String?
    var nextRetryAt: String?
    var planRevisionId: String?
    var generatedPlan: AutoPlanGeneratedPlan?
    var generated: Bool
}

/// Maps future planned running sessions onto the proxy's durable Garmin sync
/// contract. Existing Garmin IDs are sent so the server can adopt already
/// synced sessions instead of creating duplicates.
func garminSyncWorkouts(from sessions: [WorkoutSession], calendar: Calendar = .current) -> [GarminSyncWorkout] {
    sessions
        .filter { $0.discipline == .running && $0.status == .planned }
        .map { session in
            GarminSyncWorkout(
                sessionId: session.id.uuidString,
                title: session.title,
                date: calendar.text(of: session.scheduledDate),
                kind: session.runKindRaw,
                distanceKm: session.plannedDistanceKm,
                durationMinutes: session.estimatedDurationMinutes,
                target: GarminSyncTarget(
                    type: session.runTargetTypeRaw,
                    low: session.runTargetLow,
                    high: session.runTargetHigh
                ),
                notes: session.runZone,
                existingGarminWorkoutId: session.garminWorkoutId.isEmpty ? nil : session.garminWorkoutId,
                steps: session.runSteps.isEmpty ? nil : session.runSteps
            )
        }
}

/// Applies the durable proxy sync status to matching sessions. Synced items
/// receive their Garmin ID and push timestamp; failed/retrying items keep their
/// error for the UI.
@discardableResult
func applyGarminSyncResults(_ results: [GarminSyncWorkoutStatus], to sessions: [WorkoutSession], at date: Date = Date()) -> Int {
    var applied = 0
    for result in results {
        guard let session = sessions.first(where: { $0.id.uuidString == result.sessionId }) else { continue }
        session.garminSyncStatus = result.status
        session.garminSyncError = result.error ?? ""
        session.garminSyncUpdatedAt = date
        if result.status == .synced {
            session.garminWorkoutId = result.garminWorkoutId ?? session.garminWorkoutId
            session.pushedToGarminAt = parseGarminSyncDate(result.pushedAt) ?? date
        }
        applied += 1
    }
    return applied
}

private func parseGarminSyncDate(_ value: String?) -> Date? {
    guard let value, !value.isEmpty else { return nil }
    return ISO8601DateFormatter().date(from: value)
}

struct CoachSessionResponse: Codable, Equatable {
    var title: String
    var dayOffset: Int
    var focus: String
    var plannedEffort: CoachPlannedEffortResponse? = nil
    var purpose: String
    var estimatedDurationMinutes: Int
    var progressionRationale: String
    var safetyNotes: [String]
    var loggingFieldsRequired: [String]
    var exercises: [CoachExerciseResponse]
}

struct CoachExerciseResponse: Codable, Equatable {
    var exercise: String
    var sets: Int
    var reps: Int
    var seconds: Int
    var restSeconds: Int
    var intensity: String
    var plannedEffort: CoachPlannedEffortResponse? = nil
}

struct CoachPlannedEffortResponse: Codable, Equatable {
    var label: String
    var targetRPE: Int
    var targetRIR: Int
    var stimulus: String
    var reason: String

    var plannedEffort: PlannedEffort? {
        guard
            let label = PlannedEffortLabel(rawValue: label),
            let stimulus = EffortStimulus(rawValue: stimulus)
        else { return nil }

        return PlannedEffort(
            label: label,
            targetRPE: targetRPE,
            targetRIR: targetRIR,
            stimulus: stimulus,
            reason: reason
        )
    }
}

enum CoachVerdictRefreshFlag {
    static let needsRefreshKey = "coachVerdictNeedsRefresh"
    static let lastAttemptKey = "coachVerdictLastRefreshAttemptAt"
    static let retryInterval: TimeInterval = 10 * 60
}

/// The coach read is refreshed when a previous refresh failed (the retry
/// flag) or when newer training or a fresh morning snapshot exists.
func coachReadRefreshIsDue(
    retryFlag: Bool,
    latestLog: PerformanceLog?,
    latestConfirmedRun: RunLog?,
    latestSnapshot: GarminDailySnapshot?,
    latestVerdict: CoachVerdict?
) -> Bool {
    retryFlag || coachVerdictNeedsRefresh(
        latestLog: latestLog,
        latestConfirmedRun: latestConfirmedRun,
        latestSnapshot: latestSnapshot,
        latestVerdict: latestVerdict
    )
}

/// The newest plan the coach generated. Rule records (old deload markers)
/// are not plans.
func latestAIPlan(from plans: [CoachPlan]) -> CoachPlan? {
    plans
        .filter { $0.sourceRaw == PlanSource.ai.rawValue }
        .max { $0.generatedAt < $1.generatedAt }
}

/// Background Garmin pulls run at most every 30 minutes after a success and
/// back off 10 minutes after a failed attempt (logged out, sidecar down).
func shouldAttemptGarminSync(now: Date, lastSuccessAt: Double, lastAttemptAt: Double) -> Bool {
    let t = now.timeIntervalSince1970
    return t - lastSuccessAt > 30 * 60 && t - lastAttemptAt > 10 * 60
}

/// A training-day, running-day or long-run-day change asks for one forced
/// replan, sent when the athlete leaves Profile (or on the next app open).
enum PlanRefreshRequest {
    static let key = "planRefreshAfterScheduleChange"

    static func mark(defaults: UserDefaults = .standard) {
        defaults.set(true, forKey: key)
    }

    /// True until the server has been asked: what it has was made without the change.
    static func isPending(defaults: UserDefaults = .standard) -> Bool {
        defaults.bool(forKey: key)
    }

    static func consume(defaults: UserDefaults = .standard) -> Bool {
        guard isPending(defaults: defaults) else { return false }
        defaults.set(false, forKey: key)
        return true
    }

    /// Ask again when the replan never reached the proxy (offline, busy).
    /// A proxy answer, even a failure, ends it: no forced-replan loop.
    static func shouldRetry(after outcome: AutoPlanTriggerOutcome) -> Bool {
        !outcome.appliedNewPlan && !outcome.reachedProxy
    }
}

/// Builds the coach request from a fresh fetch, never from view @Query
/// arrays that an awaited replan may have changed or deleted underneath.
@MainActor
func makeCoachRequestFromStore(profile: UserProfile, modelID: String, in modelContext: ModelContext) throws -> CoachPlanRequest {
    makeCoachRequest(
        profile: profile,
        modelID: modelID,
        logs: try modelContext.fetch(FetchDescriptor<PerformanceLog>(sortBy: [SortDescriptor(\.completedAt, order: .reverse)])),
        sessions: try modelContext.fetch(FetchDescriptor<WorkoutSession>(sortBy: [SortDescriptor(\.scheduledDate)])),
        prescriptions: try modelContext.fetch(FetchDescriptor<SetPrescription>(sortBy: [SortDescriptor(\.orderIndex)])),
        raceGoal: try modelContext.fetch(FetchDescriptor<RaceGoal>(sortBy: [SortDescriptor(\.createdAt)])).first,
        runLogs: try modelContext.fetch(FetchDescriptor<RunLog>(sortBy: [SortDescriptor(\.completedAt, order: .reverse)])),
        weekStart: rollingPlanStart(),
        currentPlanGeneratedAt: latestAIPlan(from: try modelContext.fetch(FetchDescriptor<CoachPlan>()))?.generatedAt
    )
}

/// The one way the app refreshes the coach read. Clears the retry flag on
/// success and keeps it set on failure, so the next app open retries.
@MainActor
enum CoachReadRefresher {
    @discardableResult
    static func refresh(
        endpoint: String,
        profile: UserProfile,
        modelID: String,
        sourceLogId: UUID? = nil,
        in modelContext: ModelContext
    ) async -> Bool {
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: CoachVerdictRefreshFlag.lastAttemptKey)
        do {
            let request = try makeCoachRequestFromStore(profile: profile, modelID: modelID, in: modelContext)
            let response = try await LocalCoachClient(endpointString: endpoint).generateVerdict(request: request)
            modelContext.insert(CoachVerdict(response: response, sourceLogId: sourceLogId))
            try modelContext.save()
            UserDefaults.standard.set(false, forKey: CoachVerdictRefreshFlag.needsRefreshKey)
            return true
        } catch {
            UserDefaults.standard.set(true, forKey: CoachVerdictRefreshFlag.needsRefreshKey)
            return false
        }
    }

    /// Refreshes on app open when due, at most every 10 minutes.
    static func refreshIfDue(endpoint: String, profile: UserProfile, modelID: String, in modelContext: ModelContext) async {
        let lastAttempt = UserDefaults.standard.double(forKey: CoachVerdictRefreshFlag.lastAttemptKey)
        guard Date().timeIntervalSince1970 - lastAttempt > CoachVerdictRefreshFlag.retryInterval else { return }
        let latestLog = try? modelContext.fetch(FetchDescriptor<PerformanceLog>(sortBy: [SortDescriptor(\.completedAt, order: .reverse)])).first
        let latestRun = confirmedRunLogs(from: (try? modelContext.fetch(FetchDescriptor<RunLog>())) ?? []).last
        let latestSnapshot = try? modelContext.fetch(FetchDescriptor<GarminDailySnapshot>(sortBy: [SortDescriptor(\.date, order: .reverse)])).first
        let latestVerdict = try? modelContext.fetch(FetchDescriptor<CoachVerdict>(sortBy: [SortDescriptor(\.createdAt, order: .reverse)])).first
        guard coachReadRefreshIsDue(
            retryFlag: UserDefaults.standard.bool(forKey: CoachVerdictRefreshFlag.needsRefreshKey),
            latestLog: latestLog,
            latestConfirmedRun: latestRun,
            latestSnapshot: latestSnapshot,
            latestVerdict: latestVerdict
        ) else { return }
        await refresh(endpoint: endpoint, profile: profile, modelID: modelID, in: modelContext)
    }
}

func makeCoachRequest(
    profile: UserProfile,
    modelID: String,
    logs: [PerformanceLog],
    sessions: [WorkoutSession],
    prescriptions: [SetPrescription] = [],
    raceGoal: RaceGoal? = nil,
    runLogs: [RunLog] = [],
    weekStart: Date = rollingPlanStart(),
    timeZone: TimeZone = .current,
    currentPlanGeneratedAt: Date? = nil
) -> CoachPlanRequest {
    let selectedDays = TrainingWeekday.normalized(profile.trainingDays, weeklySessions: profile.weeklySessions)
    let dayOffsets = TrainingWeekday.dayOffsets(
        for: Set(selectedDays),
        weeklySessions: selectedDays.count,
        weekStart: weekStart
    ).filter { (1...6).contains($0) }
    let prescriptionsBySession = Dictionary(grouping: prescriptions, by: \.sessionId)
    let recentRunLogs = coachRecentRunLogs(from: runLogs, weekStart: weekStart)
    let plannedRuns = Dictionary(
        sessions.filter { $0.discipline == .running }.map { ($0.id, $0) },
        uniquingKeysWith: { first, _ in first }
    )
    let plannedRunKinds = plannedRuns.mapValues(\.runKindRaw)
    let timed5Ks = timedFiveKs(in: runLogs)
    let running = raceGoal.map { goal in
        CoachRunningRequest(
            raceGoal: CoachRunningGoal(
                name: goal.name,
                raceDate: goal.day(),
                distanceKm: goal.distanceKm,
                elevationGainM: goal.elevationGainM,
                goalSeconds: goal.isSpeedGoal && goal.goalSeconds > 0 ? goal.goalSeconds : nil,
                currentSeconds: goal.isSpeedGoal && goal.currentSeconds > 0 ? goal.currentSeconds : nil,
                currentMeasuredAt: goal.isSpeedGoal && goal.currentSeconds > 0 ? goal.currentMeasuredAt : nil,
                timed5Ks: goal.isSpeedGoal && !timed5Ks.isEmpty ? timed5Ks : nil
            ),
            baselineWeeklyKm: goal.baselineWeeklyKm,
            longestRecentRunKm: goal.longestRecentRunKm,
            runningDays: TrainingWeekday.allCases.filter { profile.runningDays.contains($0) }.map(\.rawValue),
            // An empty selection must stay unconstrained; dayOffsets would otherwise
            // fall back to the default Monday plan and contradict runningDays: [].
            runningDayOffsets: profile.runningDays.isEmpty ? [] : TrainingWeekday.dayOffsets(
                for: profile.runningDays,
                weeklySessions: profile.runningDays.count,
                weekStart: weekStart
            ).filter { (1...6).contains($0) },
            // A long-run day outside the selected running days would make the proxy's
            // placement constraint unsatisfiable, so omit it entirely in that case.
            longRunDay: profile.longRunDay
                .flatMap { profile.runningDays.contains($0) ? $0.rawValue : nil },
            longRunDayOffset: profile.longRunDay
                .flatMap { profile.runningDays.contains($0) ? $0 : nil }
                .flatMap { TrainingWeekday.dayOffsets(for: [$0], weeklySessions: 1, weekStart: weekStart).first }
                .flatMap { (1...6).contains($0) ? $0 : nil },
            recentRuns: recentRunLogs
                .map {
                    let planned = plannedRuns[$0.sessionId]
                    let hasRepetitions = !repetitionLaps($0.laps, plannedKind: planned?.runKind).isEmpty
                    let notes = $0.notes.trimmingCharacters(in: .whitespacesAndNewlines)
                    return CoachRunSummary(
                        completedAt: $0.completedAt,
                        distanceKm: $0.distanceKm,
                        movingSeconds: $0.movingSeconds,
                        elevationGainM: $0.elevationGainM,
                        elevationLossM: $0.elevationLossM > 0 ? $0.elevationLossM : nil,
                        averageHr: $0.averageHr > 0 ? $0.averageHr : nil,
                        rpe: $0.rpe > 0 ? $0.rpe : nil,
                        feelScore: $0.ratedFeel,
                        notes: notes.isEmpty ? nil : notes,
                        kind: coachRunKind(for: $0, plannedKindsBySessionId: plannedRunKinds, peers: recentRunLogs),
                        laps: hasRepetitions ? $0.laps : nil,
                        plannedTarget: hasRepetitions ? planned.flatMap(coachRunTarget(of:)) : nil
                    )
                }
        )
    }

    return CoachPlanRequest(
        userId: profile.id.uuidString,
        model: CoachModelCatalog.normalized(modelID),
        baseline: CoachBaseline(
            pullUps: profile.baselinePullUps,
            pushUps: profile.baselinePushUps,
            plankSeconds: profile.baselinePlankSeconds
        ),
        goals: CoachGoals(
            pullUps: profile.goalPullUps,
            pushUps: profile.goalPushUps,
            plankSeconds: profile.goalPlankSeconds
        ),
        profileNotes: coachProfileNotes(for: profile),
        weekStart: weekStart,
        weeklySessions: selectedDays.count,
        trainingDays: selectedDays.map(\.rawValue),
        trainingDayOffsets: dayOffsets,
        equipment: profile.equipment.map(\.rawValue).sorted(),
        targetDate: profile.targetDate,
        trainingLogs: coachHistoryLogs(from: logs).map {
            CoachLog(
                id: $0.id.uuidString,
                sessionId: $0.sessionId.uuidString,
                completedAt: $0.completedAt,
                pullUps: $0.pullUps,
                pushUps: $0.pushUps,
                plankSeconds: $0.plankSeconds,
                loggedPullUps: $0.loggedPullUps,
                loggedPushUps: $0.loggedPushUps,
                loggedPlankSeconds: $0.loggedPlankSeconds,
                rpe: $0.rpe,
                painLevel: $0.painLevel,
                fatigueLevel: $0.fatigueLevel,
                notes: $0.notes,
                plannedRPE: $0.hasPlannedRPESnapshot ? $0.plannedRPE : nil,
                actualRPE: $0.rpe,
                rpeDelta: $0.rpeDelta,
                rpeSummary: $0.rpeSummaryText,
                plannedEffortLabel: $0.plannedEffortLabelAtLog?.rawValue,
                plannedEffortReason: $0.plannedEffortReasonAtLog.isEmpty ? nil : $0.plannedEffortReasonAtLog
            )
        },
        plannedSessions: coachPlannedSessions(from: sessions).map { session in
            CoachPlannedSession(
                id: session.id.uuidString,
                scheduledDate: session.scheduledDate,
                title: session.title,
                focus: session.focus.rawValue,
                status: session.status.rawValue,
                exercises: (prescriptionsBySession[session.id] ?? [])
                    .sorted { $0.orderIndex < $1.orderIndex }
                    .map {
                        CoachPlannedExercisePrescription(
                            exercise: $0.exercise.rawValue,
                            sets: $0.sets,
                            targetReps: $0.targetReps,
                            targetSeconds: $0.targetSeconds,
                            restSeconds: $0.restSeconds > 0 ? $0.restSeconds : nil,
                            plannedEffortLabel: $0.plannedEffortLabel?.rawValue,
                            plannedEffortStimulus: $0.plannedEffortStimulus?.rawValue
                        )
                    },
                discipline: session.isRun ? Discipline.running.rawValue : nil,
                runKind: session.isRun && !session.runKindRaw.isEmpty ? session.runKindRaw : nil,
                distanceKm: session.isRun ? session.plannedDistanceKm : nil,
                elevationMeters: session.isRun ? session.plannedElevationM : nil,
                durationMinutes: session.isRun ? session.estimatedDurationMinutes : nil,
                target: coachRunTarget(of: session),
                zone: session.isRun && !session.runZone.isEmpty ? session.runZone : nil,
                steps: session.runSteps.isEmpty ? nil : session.runSteps
            )
        },
        strengthResults: StrengthLevel(profile: profile, logs: logs, sessions: sessions, prescriptions: prescriptions).results,
        planBlockStartedAt: profile.planStartDay(),
        planBlockId: profile.planBlockId,
        currentPlanGeneratedAt: currentPlanGeneratedAt,
        running: running,
        timeZone: timeZone.identifier,
        supportedExercises: ExerciseKind.allCases.map(\.rawValue)
    )
}

/// The athlete's notes for the coach: pain notes, plus the session length
/// cap when one is set. The request has no field for it; the planner reads
/// these notes.
func coachProfileNotes(for profile: UserProfile) -> String {
    guard profile.sessionMinutes > 0 else { return profile.painNotes }
    let cap = "Keep each strength session within \(profile.sessionMinutes) minutes."
    let notes = profile.painNotes.trimmingCharacters(in: .whitespacesAndNewlines)
    return notes.isEmpty ? cap : "\(notes) \(cap)"
}

func coachHistoryLogs(from logs: [PerformanceLog], now: Date = Date()) -> [PerformanceLog] {
    let cutoff = Calendar.current.date(byAdding: .month, value: -3, to: now) ?? Date.distantPast
    return logs
        .filter { $0.completedAt >= cutoff }
        .sorted { $0.completedAt < $1.completedAt }
}

/// What the plan asks of a run, nil when it asks nothing.
func coachRunTarget(of session: WorkoutSession) -> CoachPlannedRunTarget? {
    guard session.isRun, !session.runTargetTypeRaw.isEmpty else { return nil }
    return CoachPlannedRunTarget(type: session.runTargetTypeRaw, low: session.runTargetLow, high: session.runTargetHigh)
}

/// Confirmed runs from the last 10 weeks (at most 90), oldest first: enough
/// for the coach to see a few full block weeks plus their 4-week averages
/// when it decides on a planned recovery week.
func coachRecentRunLogs(from runLogs: [RunLog], weekStart: Date) -> [RunLog] {
    let cutoff = Calendar.current.date(byAdding: .day, value: -70, to: weekStart) ?? Date.distantPast
    return Array(confirmedRunLogs(from: runLogs).filter { $0.completedAt >= cutoff }.suffix(90))
}

func coachPlannedSessions(from sessions: [WorkoutSession], now: Date = Date()) -> [WorkoutSession] {
    let start = Calendar.current.date(byAdding: .month, value: -2, to: now) ?? Date.distantPast
    let end = Calendar.current.date(byAdding: .month, value: 1, to: now) ?? Date.distantFuture
    return sessions
        .filter { $0.scheduledDate >= start && $0.scheduledDate <= end }
        .sorted { $0.scheduledDate < $1.scheduledDate }
}
