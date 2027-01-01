import Foundation
import SwiftData

enum LockinCurrentUser {
    static let displayName = "Erwin vink"

    static func normalizedProfileName(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = trimmed.lowercased()
        if trimmed.isEmpty || ["athlete", "erwin", "edwin fink"].contains(normalized) {
            return displayName
        }
        return trimmed
    }
}

func ensureCurrentUserProfile(_ profile: UserProfile, in modelContext: ModelContext) {
    let normalized = LockinCurrentUser.normalizedProfileName(profile.name)
    guard profile.name != normalized else { return }
    profile.name = normalized
    try? modelContext.save()
}

/// A race from before the app kept its day gets the one it has here and now.
func keepRaceDay(in modelContext: ModelContext) {
    for race in (try? modelContext.fetch(FetchDescriptor<RaceGoal>())) ?? [] where race.chosenDay.isEmpty {
        race.setDay(race.day())
    }
    try? modelContext.save()
}

enum PlannedEffortLabel: String, CaseIterable, Codable {
    case light
    case medium
    case hard
    case veryHard = "very_hard"
    case maxOutput = "max_output"

    var title: String {
        switch self {
        case .light: "Light"
        case .medium: "Medium"
        case .hard: "Hard"
        case .veryHard: "Very hard"
        case .maxOutput: "Max output"
        }
    }

    var defaultTargetRPE: Int {
        switch self {
        case .light: 3
        case .medium: 6
        case .hard: 7
        case .veryHard: 9
        case .maxOutput: 10
        }
    }

    static func fromRPE(_ value: Int) -> PlannedEffortLabel {
        switch value {
        case ...4: .light
        case 5...6: .medium
        case 7...8: .hard
        case 9: .veryHard
        default: .maxOutput
        }
    }

    static func fromLegacyIntensity(_ value: String) -> PlannedEffortLabel? {
        let normalized = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if normalized.contains("max") { return .maxOutput }
        if normalized.contains("very hard") || normalized.contains("near") { return .veryHard }
        if normalized.contains("hard") || normalized.contains("challeng") || normalized.contains("difficult") || normalized.contains("high") { return .hard }
        if normalized.contains("moderate") || normalized.contains("medium") || normalized.contains("controlled") || normalized.contains("support") { return .medium }
        if normalized.contains("light") || normalized.contains("easy") || normalized.contains("recovery") || normalized.contains("warm") { return .light }
        return nil
    }
}

enum EffortStimulus: String, CaseIterable, Codable {
    case recovery
    case technique
    case volume
    case strength
    case test
}

struct PlannedEffort: Equatable {
    var label: PlannedEffortLabel
    var targetRPE: Int
    var targetRIR: Int
    var stimulus: EffortStimulus
    var reason: String

    static func light(_ reason: String = "Easy support work.") -> PlannedEffort {
        PlannedEffort(label: .light, targetRPE: 3, targetRIR: 6, stimulus: .technique, reason: reason)
    }

    static func medium(_ reason: String = "Repeatable capacity work.") -> PlannedEffort {
        PlannedEffort(label: .medium, targetRPE: 6, targetRIR: 4, stimulus: .volume, reason: reason)
    }

    static func hard(_ reason: String = "Productive goal stimulus.") -> PlannedEffort {
        PlannedEffort(label: .hard, targetRPE: 7, targetRIR: 3, stimulus: .strength, reason: reason)
    }
}

/// Every exercise the coach can plan. Mirrors the proxy's exercise library
/// (Proxy/src/coach/skills/fitness-coach-planner/references/exercise-library.json);
/// a proxy test keeps the two lists identical, because a plan with an
/// unknown name is rejected here.
enum ExerciseKind: String, CaseIterable, Codable, Identifiable {
    case pullUp
    case pushUp
    case plank
    case scapularPull
    case hollowHold
    case inclinePushUp
    case pikePushUp
    case deadHang
    case shoulderMobility
    case negativePullUp
    case bandAssistedPullUp
    case invertedRow
    case archerPullUp
    case lSitPullUp
    case weightedPullUp
    case kneePushUp
    case diamondPushUp
    case declinePushUp
    case deficitPushUp
    case archerPushUp
    case weightedPushUp
    case sidePlank
    case longLeverPlank
    case rkcPlank
    case splitSquat
    case calfRaise
    case dumbbellHinge
    case weightedPlank

    var id: String { rawValue }

    var title: String {
        switch self {
        case .pullUp: "Pull-up"
        case .pushUp: "Push-up"
        case .plank: "Plank"
        case .scapularPull: "Scapular pull"
        case .hollowHold: "Hollow hold"
        case .inclinePushUp: "Incline push-up"
        case .pikePushUp: "Pike push-up"
        case .deadHang: "Dead hang"
        case .shoulderMobility: "Shoulder mobility"
        case .negativePullUp: "Negative pull-up"
        case .bandAssistedPullUp: "Band-assisted pull-up"
        case .invertedRow: "Inverted row"
        case .archerPullUp: "Archer pull-up"
        case .lSitPullUp: "L-sit pull-up"
        case .weightedPullUp: "Weighted pull-up"
        case .kneePushUp: "Knee push-up"
        case .diamondPushUp: "Diamond push-up"
        case .declinePushUp: "Decline push-up"
        case .deficitPushUp: "Deficit push-up"
        case .archerPushUp: "Archer push-up"
        case .weightedPushUp: "Weighted push-up"
        case .sidePlank: "Side plank"
        case .longLeverPlank: "Long-lever plank"
        case .rkcPlank: "RKC plank"
        case .splitSquat: "Split squat"
        case .calfRaise: "Calf raise"
        case .dumbbellHinge: "Dumbbell Romanian deadlift"
        case .weightedPlank: "Weighted plank"
        }
    }
}

enum EquipmentKind: String, CaseIterable, Codable, Identifiable {
    case pullUpBar
    case resistanceBand
    case dipBars
    case dumbbells
    case backpack
    case yogaMat

    var id: String { rawValue }

    var title: String {
        switch self {
        case .pullUpBar: "Pull-up bar"
        case .resistanceBand: "Resistance band"
        case .dipBars: "Dip bars"
        case .dumbbells: "Dumbbells"
        case .backpack: "Loaded backpack"
        case .yogaMat: "Yoga mat"
        }
    }
}

enum TrainingWeekday: String, CaseIterable, Codable, Identifiable {
    case monday
    case tuesday
    case wednesday
    case thursday
    case friday
    case saturday
    case sunday

    var id: String { rawValue }

    var title: String {
        switch self {
        case .monday: "Monday"
        case .tuesday: "Tuesday"
        case .wednesday: "Wednesday"
        case .thursday: "Thursday"
        case .friday: "Friday"
        case .saturday: "Saturday"
        case .sunday: "Sunday"
        }
    }

    var shortTitle: String {
        switch self {
        case .monday: "Mo"
        case .tuesday: "Tu"
        case .wednesday: "We"
        case .thursday: "Th"
        case .friday: "Fr"
        case .saturday: "Sa"
        case .sunday: "Su"
        }
    }

    var calendarWeekday: Int {
        switch self {
        case .sunday: 1
        case .monday: 2
        case .tuesday: 3
        case .wednesday: 4
        case .thursday: 5
        case .friday: 6
        case .saturday: 7
        }
    }

    static func defaultTrainingDays(for sessionCount: Int) -> Set<TrainingWeekday> {
        let ordered: [TrainingWeekday]
        switch sessionCount {
        case 1:
            ordered = [.monday]
        case 2:
            ordered = [.monday, .thursday]
        case 3:
            ordered = [.monday, .wednesday, .saturday]
        case 4:
            ordered = [.monday, .wednesday, .friday, .saturday]
        case 5:
            ordered = [.monday, .tuesday, .thursday, .friday, .saturday]
        case 6:
            ordered = [.monday, .tuesday, .wednesday, .thursday, .friday, .saturday]
        default:
            ordered = Array(Self.allCases.prefix(max(1, min(6, sessionCount))))
        }
        return Set(ordered)
    }

    static func normalized(_ days: Set<TrainingWeekday>, weeklySessions: Int) -> [TrainingWeekday] {
        let selected = days.isEmpty ? defaultTrainingDays(for: weeklySessions) : days
        let capped = selected.intersection(Self.allCases)
        return Self.allCases.filter { capped.contains($0) }.prefix(6).map { $0 }
    }

    static func dayOffsets(for days: Set<TrainingWeekday>, weeklySessions: Int, weekStart: Date, calendar: Calendar = .current) -> [Int] {
        let startWeekday = calendar.component(.weekday, from: calendar.startOfDay(for: weekStart))
        return normalized(days, weeklySessions: weeklySessions)
            .map { ($0.calendarWeekday - startWeekday + 7) % 7 }
            .sorted()
    }

    static func storageValue(for days: Set<TrainingWeekday>, weeklySessions: Int) -> String {
        normalized(days, weeklySessions: weeklySessions)
            .map(\.rawValue)
            .joined(separator: ",")
    }
}

enum SessionStatus: String, Codable {
    case planned
    case completed
    case partial
    case missed
    case deload
}

enum SessionFocus: String, Codable {
    case pull
    case push
    case core
    case mixed
    case recovery

    var title: String { rawValue.capitalized }
}

enum PlanSource: String, Codable {
    case rules
    case ai
}

enum Discipline: String, Codable {
    case strength
    case running
}

enum RunKind: String, CaseIterable, Codable {
    case easy, long, recovery, hills, tempo, intervals, race

    var title: String {
        switch self {
        case .easy: "Easy Run"
        case .long: "Long Run"
        case .recovery: "Recovery Run"
        case .hills: "Hill Session"
        case .tempo: "Tempo Run"
        case .intervals: "Intervals"
        case .race: "Race"
        }
    }

    var isHard: Bool {
        switch self {
        case .long, .tempo, .intervals, .hills, .race: true
        case .easy, .recovery: false
        }
    }

    /// The runs the coach plans as repetitions or one fast block.
    var isQuality: Bool {
        switch self {
        case .tempo, .intervals, .hills: true
        case .easy, .long, .recovery, .race: false
        }
    }
}

enum RunTargetType: String, Codable {
    case pace   // low/high in seconds per km
    case hr     // low/high in bpm
}

enum RunLogSource: String, Codable {
    case manual
    case garmin
}

enum GarminWorkoutSyncStatus: String, Codable {
    case pending
    case blockedOnDelete = "blocked_on_delete"
    case retrying
    case synced
    case failed
    case deleted
}

@Model
final class UserProfile {
    var id: UUID = UUID()
    var createdAt: Date = Date()
    var name: String = "Athlete"
    var targetDate: Date = Date()
    var weeklySessions: Int = 4
    var sessionMinutes: Int = 0
    var trainingDaysRaw: String = ""
    var equipmentRaw: String = ""
    var baselinePullUps: Int = 0
    var baselinePushUps: Int = 0
    var baselinePlankSeconds: Int = 0
    var goalPullUps: Int = 50
    var goalPushUps: Int = 100
    var goalPlankSeconds: Int = 300
    var strictFormAccepted: Bool = true
    var remindersEnabled: Bool = false
    var reminderHour: Int = 9
    var reminderMinute: Int = 0
    var painNotes: String = ""
    var runningDaysRaw: String = ""
    var longRunDayRaw: String = ""
    /// Set by "Start a new plan". Nil on profiles from before that existed,
    /// which read as their creation date (see `planBlockStartedAt`).
    var planBlockStartedAtRaw: Date? = nil
    /// The half year the coach wrote (`SeasonPlan`) as JSON; nil when there is none.
    var seasonData: Data? = nil

    init(
        id: UUID = UUID(),
        createdAt: Date = Date(),
        name: String = "Athlete",
        targetDate: Date,
        weeklySessions: Int,
        sessionMinutes: Int = 0,
        trainingDays: Set<TrainingWeekday> = [],
        equipment: Set<EquipmentKind>,
        baselinePullUps: Int,
        baselinePushUps: Int,
        baselinePlankSeconds: Int,
        goalPullUps: Int = 50,
        goalPushUps: Int = 100,
        goalPlankSeconds: Int = 300,
        strictFormAccepted: Bool = true,
        remindersEnabled: Bool = false,
        reminderHour: Int = 9,
        reminderMinute: Int = 0,
        painNotes: String = ""
    ) {
        self.id = id
        self.createdAt = createdAt
        self.name = name
        self.targetDate = targetDate
        self.weeklySessions = weeklySessions
        self.sessionMinutes = sessionMinutes
        let resolvedTrainingDays = trainingDays.isEmpty ? TrainingWeekday.defaultTrainingDays(for: weeklySessions) : trainingDays
        self.trainingDaysRaw = TrainingWeekday.storageValue(for: resolvedTrainingDays, weeklySessions: weeklySessions)
        self.equipmentRaw = equipment.map(\.rawValue).sorted().joined(separator: ",")
        self.baselinePullUps = baselinePullUps
        self.baselinePushUps = baselinePushUps
        self.baselinePlankSeconds = baselinePlankSeconds
        self.goalPullUps = goalPullUps
        self.goalPushUps = goalPushUps
        self.goalPlankSeconds = goalPlankSeconds
        self.strictFormAccepted = strictFormAccepted
        self.remindersEnabled = remindersEnabled
        self.reminderHour = Self.normalizedReminderHour(reminderHour)
        self.reminderMinute = Self.normalizedReminderMinute(reminderMinute)
        self.painNotes = painNotes
    }

    var equipment: Set<EquipmentKind> {
        get {
            Set(equipmentRaw.split(separator: ",").compactMap { EquipmentKind(rawValue: String($0)) })
        }
        set {
            equipmentRaw = newValue.map(\.rawValue).sorted().joined(separator: ",")
        }
    }

    /// When the current plan block began: the last "Start a new plan", or
    /// the day the profile was created.
    var planBlockStartedAt: Date {
        get { planBlockStartedAtRaw ?? createdAt }
        set { planBlockStartedAtRaw = newValue }
    }

    /// Which plan block this is. The server gives it back with every plan it
    /// makes, so one that was made for the plan before never counts for this one.
    var planBlockId: String { String(Int(planBlockStartedAt.timeIntervalSince1970)) }

    var trainingDays: Set<TrainingWeekday> {
        get {
            let parsed = Set(trainingDaysRaw.split(separator: ",").compactMap { TrainingWeekday(rawValue: String($0)) })
            return Set(TrainingWeekday.normalized(parsed, weeklySessions: weeklySessions))
        }
        set {
            let resolved = Set(TrainingWeekday.normalized(newValue, weeklySessions: newValue.count))
            weeklySessions = resolved.count
            trainingDaysRaw = TrainingWeekday.storageValue(for: resolved, weeklySessions: weeklySessions)
        }
    }

    var trainingDayLabels: [String] {
        TrainingWeekday.normalized(trainingDays, weeklySessions: weeklySessions).map(\.shortTitle)
    }

    var runningDays: Set<TrainingWeekday> {
        get {
            Set(runningDaysRaw.split(separator: ",").compactMap { TrainingWeekday(rawValue: String($0)) })
        }
        set {
            runningDaysRaw = TrainingWeekday.allCases
                .filter { newValue.contains($0) }
                .map(\.rawValue)
                .joined(separator: ",")
        }
    }

    var longRunDay: TrainingWeekday? {
        get { TrainingWeekday(rawValue: longRunDayRaw) }
        set { longRunDayRaw = newValue?.rawValue ?? "" }
    }

    var reminderTime: Date {
        get {
            let calendar = Calendar.current
            return calendar.date(
                bySettingHour: Self.normalizedReminderHour(reminderHour),
                minute: Self.normalizedReminderMinute(reminderMinute),
                second: 0,
                of: Date()
            ) ?? Date()
        }
        set {
            let components = Calendar.current.dateComponents([.hour, .minute], from: newValue)
            reminderHour = Self.normalizedReminderHour(components.hour ?? reminderHour)
            reminderMinute = Self.normalizedReminderMinute(components.minute ?? reminderMinute)
        }
    }

    private static func normalizedReminderHour(_ value: Int) -> Int {
        min(23, max(0, value))
    }

    private static func normalizedReminderMinute(_ value: Int) -> Int {
        min(59, max(0, value))
    }
}

@Model
final class WorkoutSession {
    var id: UUID = UUID()
    var scheduledDate: Date = Date()
    var title: String = ""
    var weekIndex: Int = 0
    var focusRaw: String = SessionFocus.mixed.rawValue
    var statusRaw: String = SessionStatus.planned.rawValue
    var scoreImpact: Int = 0
    var summary: String = ""
    var plannedEffortLabelRaw: String = ""
    var plannedEffortTargetRPE: Int = 0
    var plannedEffortReason: String = ""
    var estimatedDurationMinutes: Int = 0
    var disciplineRaw: String = Discipline.strength.rawValue
    var runKindRaw: String = ""
    var plannedDistanceKm: Double = 0
    var plannedElevationM: Int = 0
    var runTargetTypeRaw: String = ""
    var runTargetLow: Int = 0
    var runTargetHigh: Int = 0
    var runZone: String = ""
    /// The run's steps as JSON (`[RunStep]`); nil for a run without them.
    var runStepsData: Data? = nil
    /// The coach's advice on how to run it, one note per line.
    var coachNotes: String = ""
    var garminWorkoutId: String = ""
    var pushedToGarminAt: Date? = nil
    var garminSyncStatusRaw: String = ""
    var garminSyncError: String = ""
    var garminSyncUpdatedAt: Date? = nil
    var createdAt: Date = Date()

    init(
        id: UUID = UUID(),
        scheduledDate: Date,
        title: String,
        weekIndex: Int,
        focus: SessionFocus,
        status: SessionStatus = .planned,
        scoreImpact: Int = 0,
        summary: String,
        plannedEffort: PlannedEffort? = nil,
        estimatedDurationMinutes: Int = 0,
        discipline: Discipline = .strength,
        runKind: RunKind? = nil,
        plannedDistanceKm: Double = 0,
        plannedElevationM: Int = 0,
        runTargetType: RunTargetType? = nil,
        runTargetLow: Int = 0,
        runTargetHigh: Int = 0,
        runZone: String = "",
        runSteps: [RunStep] = [],
        coachNotes: String = "",
        garminWorkoutId: String = "",
        pushedToGarminAt: Date? = nil,
        garminSyncStatus: GarminWorkoutSyncStatus? = nil,
        garminSyncError: String = "",
        garminSyncUpdatedAt: Date? = nil,
        createdAt: Date = Date()
    ) {
        self.id = id
        self.scheduledDate = scheduledDate
        self.title = title
        self.weekIndex = weekIndex
        self.focusRaw = focus.rawValue
        self.statusRaw = status.rawValue
        self.scoreImpact = scoreImpact
        self.summary = summary
        self.plannedEffortLabelRaw = plannedEffort?.label.rawValue ?? ""
        self.plannedEffortTargetRPE = plannedEffort?.targetRPE ?? 0
        self.plannedEffortReason = plannedEffort?.reason ?? ""
        self.estimatedDurationMinutes = max(0, estimatedDurationMinutes)
        self.disciplineRaw = discipline.rawValue
        self.runKindRaw = runKind?.rawValue ?? ""
        self.plannedDistanceKm = plannedDistanceKm
        self.plannedElevationM = plannedElevationM
        self.runTargetTypeRaw = runTargetType?.rawValue ?? ""
        self.runTargetLow = runTargetLow
        self.runTargetHigh = runTargetHigh
        self.runZone = runZone
        self.runStepsData = runSteps.isEmpty ? nil : try? JSONEncoder().encode(runSteps)
        self.coachNotes = coachNotes
        self.garminWorkoutId = garminWorkoutId
        self.pushedToGarminAt = pushedToGarminAt
        self.garminSyncStatusRaw = garminSyncStatus?.rawValue ?? ""
        self.garminSyncError = garminSyncError
        self.garminSyncUpdatedAt = garminSyncUpdatedAt
        self.createdAt = createdAt
    }

    var focus: SessionFocus { SessionFocus(rawValue: focusRaw) ?? .mixed }
    var discipline: Discipline { Discipline(rawValue: disciplineRaw) ?? .strength }
    var runKind: RunKind? { RunKind(rawValue: runKindRaw) }
    var runTargetType: RunTargetType? { RunTargetType(rawValue: runTargetTypeRaw) }
    var isRun: Bool { discipline == .running }
    var runSteps: [RunStep] {
        runStepsData.flatMap { try? JSONDecoder().decode([RunStep].self, from: $0) } ?? []
    }
    /// The coach gives every timed 5K this title (TEST_TITLE in the proxy).
    var isFiveKTest: Bool { isRun && title.localizedCaseInsensitiveContains("5K test") }
    var garminSyncStatus: GarminWorkoutSyncStatus? {
        get { GarminWorkoutSyncStatus(rawValue: garminSyncStatusRaw) }
        set { garminSyncStatusRaw = newValue?.rawValue ?? "" }
    }
    var plannedEffortLabel: PlannedEffortLabel? {
        PlannedEffortLabel(rawValue: plannedEffortLabelRaw)
    }
    /// The RPE the plan asks for; nil when the session has none.
    var plannedRPE: Int? {
        (1...10).contains(plannedEffortTargetRPE) ? plannedEffortTargetRPE : plannedEffortLabel?.defaultTargetRPE
    }
    /// What the workout is for, without the mark of a planned session.
    var purpose: String {
        (summary.hasPrefix("AI: ") ? String(summary.dropFirst(4)) : summary).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    var status: SessionStatus {
        get { SessionStatus(rawValue: statusRaw) ?? .planned }
        set { statusRaw = newValue.rawValue }
    }
}

@Model
final class WorkoutBlock {
    var id: UUID = UUID()
    var sessionId: UUID = UUID()
    var orderIndex: Int = 0
    var name: String = ""
    var detail: String = ""

    init(id: UUID = UUID(), sessionId: UUID, orderIndex: Int, name: String, detail: String) {
        self.id = id
        self.sessionId = sessionId
        self.orderIndex = orderIndex
        self.name = name
        self.detail = detail
    }
}

@Model
final class SetPrescription {
    var id: UUID = UUID()
    var sessionId: UUID = UUID()
    var blockId: UUID = UUID()
    var orderIndex: Int = 0
    var exerciseRaw: String = ExerciseKind.pullUp.rawValue
    var sets: Int = 0
    var targetReps: Int = 0
    var targetSeconds: Int = 0
    var restSeconds: Int = 0
    var intensity: String = ""
    var plannedEffortLabelRaw: String = ""
    var plannedEffortTargetRPE: Int = 0
    var plannedEffortTargetRIR: Int = 0
    var plannedEffortStimulusRaw: String = ""
    var plannedEffortReason: String = ""

    init(
        id: UUID = UUID(),
        sessionId: UUID,
        blockId: UUID,
        orderIndex: Int,
        exercise: ExerciseKind,
        sets: Int,
        targetReps: Int = 0,
        targetSeconds: Int = 0,
        restSeconds: Int,
        intensity: String,
        plannedEffort: PlannedEffort? = nil
    ) {
        self.id = id
        self.sessionId = sessionId
        self.blockId = blockId
        self.orderIndex = orderIndex
        self.exerciseRaw = exercise.rawValue
        self.sets = sets
        self.targetReps = targetReps
        self.targetSeconds = targetSeconds
        self.restSeconds = restSeconds
        self.intensity = intensity
        self.plannedEffortLabelRaw = plannedEffort?.label.rawValue ?? ""
        self.plannedEffortTargetRPE = plannedEffort?.targetRPE ?? 0
        self.plannedEffortTargetRIR = plannedEffort?.targetRIR ?? 0
        self.plannedEffortStimulusRaw = plannedEffort?.stimulus.rawValue ?? ""
        self.plannedEffortReason = plannedEffort?.reason ?? ""
    }

    var exercise: ExerciseKind { ExerciseKind(rawValue: exerciseRaw) ?? .pullUp }
    var plannedEffortLabel: PlannedEffortLabel? {
        PlannedEffortLabel(rawValue: plannedEffortLabelRaw) ?? PlannedEffortLabel.fromLegacyIntensity(intensity)
    }
    var plannedEffortStimulus: EffortStimulus? {
        EffortStimulus(rawValue: plannedEffortStimulusRaw)
    }
    /// One all-out set to see what the athlete can do now, when the coach said
    /// so. The word for the intensity in plans of before is only a guess.
    var isTest: Bool {
        plannedEffortStimulus == .test || plannedEffortLabelRaw == PlannedEffortLabel.maxOutput.rawValue
    }
}

@Model
final class PerformanceLog {
    var id: UUID = UUID()
    var sessionId: UUID = UUID()
    var completedAt: Date = Date()
    var pullUps: Int = 0
    var pushUps: Int = 0
    var plankSeconds: Int = 0
    var loggedPullUps: Bool = true
    var loggedPushUps: Bool = true
    var loggedPlankSeconds: Bool = true
    var rpe: Int = 7
    var plannedRPE: Int = 0
    var plannedEffortLabelRawAtLog: String = ""
    var plannedEffortReasonAtLog: String = ""
    var rpeSummary: String = ""
    var painLevel: Int = 0
    var fatigueLevel: Int = 5
    var notes: String = ""

    init(
        id: UUID = UUID(),
        sessionId: UUID,
        completedAt: Date = Date(),
        pullUps: Int,
        pushUps: Int,
        plankSeconds: Int,
        loggedPullUps: Bool = true,
        loggedPushUps: Bool = true,
        loggedPlankSeconds: Bool = true,
        rpe: Int,
        plannedRPE: Int = 0,
        plannedEffortLabelAtLog: PlannedEffortLabel? = nil,
        plannedEffortReasonAtLog: String = "",
        rpeSummary: String = "",
        painLevel: Int,
        fatigueLevel: Int,
        notes: String
    ) {
        self.id = id
        self.sessionId = sessionId
        self.completedAt = completedAt
        self.pullUps = pullUps
        self.pushUps = pushUps
        self.plankSeconds = plankSeconds
        self.loggedPullUps = loggedPullUps
        self.loggedPushUps = loggedPushUps
        self.loggedPlankSeconds = loggedPlankSeconds
        self.rpe = rpe
        self.plannedRPE = Self.normalizedPlannedRPE(plannedRPE)
        self.plannedEffortLabelRawAtLog = plannedEffortLabelAtLog?.rawValue ?? ""
        self.plannedEffortReasonAtLog = plannedEffortReasonAtLog
        if rpeSummary.isEmpty {
            self.rpeSummary = Self.summaryText(plannedRPE: self.plannedRPE, actualRPE: rpe)
        } else {
            self.rpeSummary = rpeSummary
        }
        self.painLevel = painLevel
        self.fatigueLevel = fatigueLevel
        self.notes = notes
    }

    var plannedEffortLabelAtLog: PlannedEffortLabel? {
        PlannedEffortLabel(rawValue: plannedEffortLabelRawAtLog)
    }

    var hasPlannedRPESnapshot: Bool {
        (1...10).contains(plannedRPE)
    }

    var rpeDelta: Int? {
        hasPlannedRPESnapshot ? rpe - plannedRPE : nil
    }

    var rpeSummaryText: String {
        rpeSummary.isEmpty ? Self.summaryText(plannedRPE: plannedRPE, actualRPE: rpe) : rpeSummary
    }

    static func summaryText(plannedRPE: Int, actualRPE: Int) -> String {
        let actual = min(10, max(1, actualRPE))
        let planned = normalizedPlannedRPE(plannedRPE)
        guard planned > 0 else { return "RPE - Actual \(actual)" }
        return "RPE - Planned \(planned) | Actual \(actual)"
    }

    private static func normalizedPlannedRPE(_ value: Int) -> Int {
        (1...10).contains(value) ? value : 0
    }
}

@Model
final class RankState {
    var id: UUID = UUID()
    var consistencyScore: Int = 0
    var streak: Int = 0
    var bestStreak: Int = 0
    var penaltyPoints: Int = 0
    var updatedAt: Date = Date()

    init(
        id: UUID = UUID(),
        consistencyScore: Int = 0,
        streak: Int = 0,
        bestStreak: Int = 0,
        penaltyPoints: Int = 0,
        updatedAt: Date = Date()
    ) {
        self.id = id
        self.consistencyScore = consistencyScore
        self.streak = streak
        self.bestStreak = bestStreak
        self.penaltyPoints = penaltyPoints
        self.updatedAt = updatedAt
    }

    var displayedBestStreak: Int {
        max(bestStreak, streak)
    }
}

@Model
final class CoachPlan {
    var id: UUID = UUID()
    var weekStart: Date = Date()
    var summary: String = ""
    var sourceRaw: String = PlanSource.rules.rawValue
    /// Kept for plans that are already stored; nothing reads it.
    var validationStatusRaw: String = "accepted"
    var generatedAt: Date = Date()

    init(
        id: UUID = UUID(),
        weekStart: Date,
        summary: String,
        source: PlanSource,
        generatedAt: Date = Date()
    ) {
        self.id = id
        self.weekStart = weekStart
        self.summary = summary
        self.sourceRaw = source.rawValue
        self.generatedAt = generatedAt
    }
}

@Model
final class CoachDecision {
    var id: UUID = UUID()
    var planId: UUID = UUID()
    var createdAt: Date = Date()
    var rationale: String = ""
    var safetyFlagsRaw: String = ""

    init(id: UUID = UUID(), planId: UUID, createdAt: Date = Date(), rationale: String, safetyFlags: [String]) {
        self.id = id
        self.planId = planId
        self.createdAt = createdAt
        self.rationale = rationale
        self.safetyFlagsRaw = safetyFlags.joined(separator: "|")
    }
}

@Model
final class CoachVerdict {
    var id: UUID = UUID()
    var createdAt: Date = Date()
    var sourceLogIdRaw: String = ""
    var headline: String = ""
    var summary: String = ""
    var latestChange: String = ""
    var recommendation: String = ""
    var runningReadRaw: String = ""
    var strengthReadRaw: String = ""
    var nextStepRaw: String = ""
    var watchItemsRaw: String = ""
    var shouldUpdatePlan: Bool = false
    var contextState: String = ""
    var safetyFlagsRaw: String = ""
    var evaluationStatusRaw: String = ""
    var evaluationStatusLabelRaw: String = ""
    var adherencePctRaw: Int = -1
    var adherenceBandRaw: String = ""
    var adherenceDueSessions: Int = 0
    var adherenceFutureSessionsExcluded: Int = 0
    var adherenceRationaleRaw: String = ""
    var readinessRationaleRaw: String = ""
    var progressRationaleRaw: String = ""
    var planDecisionActionRaw: String = ""
    var planDecisionRationaleRaw: String = ""
    var coachSnapshotRaw: String = ""

    init(
        id: UUID = UUID(),
        createdAt: Date = Date(),
        sourceLogId: UUID?,
        headline: String,
        summary: String,
        latestChange: String,
        recommendation: String,
        runningRead: String = "",
        strengthRead: String = "",
        nextStep: String = "",
        watchItems: [String] = [],
        shouldUpdatePlan: Bool,
        contextState: String,
        safetyFlags: [String],
        evaluationStatus: String = "",
        evaluationStatusLabel: String = "",
        adherencePct: Int? = nil,
        adherenceBand: String = "",
        adherenceDueSessions: Int = 0,
        adherenceFutureSessionsExcluded: Int = 0,
        adherenceRationale: String = "",
        readinessRationale: String = "",
        progressRationale: String = "",
        planDecisionAction: String = "",
        planDecisionRationale: String = "",
        coachSnapshot: String = ""
    ) {
        self.id = id
        self.createdAt = createdAt
        self.sourceLogIdRaw = sourceLogId?.uuidString ?? ""
        self.headline = headline
        self.summary = summary
        self.latestChange = latestChange
        self.recommendation = recommendation
        self.runningReadRaw = runningRead
        self.strengthReadRaw = strengthRead
        self.nextStepRaw = nextStep
        self.watchItemsRaw = watchItems.joined(separator: "|")
        self.shouldUpdatePlan = shouldUpdatePlan
        self.contextState = contextState
        self.safetyFlagsRaw = safetyFlags.joined(separator: "|")
        self.evaluationStatusRaw = evaluationStatus
        self.evaluationStatusLabelRaw = evaluationStatusLabel
        self.adherencePctRaw = adherencePct ?? -1
        self.adherenceBandRaw = adherenceBand
        self.adherenceDueSessions = max(0, adherenceDueSessions)
        self.adherenceFutureSessionsExcluded = max(0, adherenceFutureSessionsExcluded)
        self.adherenceRationaleRaw = adherenceRationale
        self.readinessRationaleRaw = readinessRationale
        self.progressRationaleRaw = progressRationale
        self.planDecisionActionRaw = planDecisionAction
        self.planDecisionRationaleRaw = planDecisionRationale
        self.coachSnapshotRaw = coachSnapshot
    }

    convenience init(response: CoachVerdictResponse, sourceLogId: UUID?) {
        self.init(
            sourceLogId: sourceLogId,
            headline: response.headline,
            summary: response.summary,
            latestChange: response.latestChange,
            recommendation: response.recommendation,
            runningRead: response.runningRead ?? "",
            strengthRead: response.strengthRead ?? "",
            nextStep: response.nextStep ?? "",
            watchItems: response.watchItems ?? response.safetyFlags,
            shouldUpdatePlan: response.shouldUpdatePlan,
            contextState: response.contextState,
            safetyFlags: response.safetyFlags,
            evaluationStatus: response.evaluation?.status ?? response.snapshot?.status ?? "",
            evaluationStatusLabel: response.evaluation?.statusLabel ?? response.snapshot?.statusLabel ?? "",
            adherencePct: response.evaluation?.adherence.completedPct ?? response.snapshot?.adherencePct,
            adherenceBand: response.evaluation?.adherence.band ?? "",
            adherenceDueSessions: response.evaluation?.adherence.dueSessions ?? 0,
            adherenceFutureSessionsExcluded: response.evaluation?.adherence.futureSessionsExcluded ?? 0,
            adherenceRationale: response.evaluation?.adherence.rationale ?? "",
            readinessRationale: response.evaluation?.readiness.rationale ?? "",
            progressRationale: response.evaluation?.progress.rationale ?? "",
            planDecisionAction: response.evaluation?.planDecision.action ?? response.snapshot?.planDecision ?? "",
            planDecisionRationale: response.evaluation?.planDecision.rationale ?? "",
            coachSnapshot: Self.snapshotStorage(response.snapshot)
        )
    }

    var sourceLogId: UUID? {
        UUID(uuidString: sourceLogIdRaw)
    }

    var safetyFlags: [String] {
        safetyFlagsRaw.split(separator: "|").map(String.init)
    }

    var runningRead: String {
        runningReadRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? latestChange : runningReadRaw
    }

    var strengthRead: String {
        strengthReadRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? recommendation : strengthReadRaw
    }

    var nextStep: String {
        nextStepRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? recommendation : nextStepRaw
    }

    var watchItems: [String] {
        let items = watchItemsRaw.split(separator: "|").map(String.init)
        return items.isEmpty ? safetyFlags.map(humanReadableCoachFlag) : items.map(humanReadableCoachFlag)
    }

    var evaluationStatus: String {
        evaluationStatusRaw.isEmpty ? contextState : evaluationStatusRaw
    }

    var evaluationStatusLabel: String {
        if !evaluationStatusLabelRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return evaluationStatusLabelRaw
        }
        return humanReadableCoachStatus(evaluationStatus)
    }

    var adherencePct: Int? {
        adherencePctRaw >= 0 ? adherencePctRaw : nil
    }

    var adherenceLabel: String {
        if let adherencePct {
            return "\(adherencePct)%"
        }
        return "Not scored"
    }

    var adherenceDetail: String {
        if adherenceDueSessions == 0 {
            return adherenceFutureSessionsExcluded > 0 ? "No due sessions yet" : "No sessions due"
        }
        let due = "\(adherenceDueSessions) due"
        if adherenceFutureSessionsExcluded == 0 { return due }
        return "\(due), \(adherenceFutureSessionsExcluded) future excluded"
    }

    var planDecisionLabel: String {
        humanReadableCoachPlanDecision(planDecisionActionRaw)
    }

    var coachEvaluationReasons: [String] {
        [adherenceRationaleRaw, readinessRationaleRaw, progressRationaleRaw, planDecisionRationaleRaw]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    private static func snapshotStorage(_ snapshot: CoachSnapshotResponse?) -> String {
        guard let snapshot, let data = try? JSONEncoder.coachEncoder.encode(snapshot) else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }
}

func humanReadableCoachFlag(_ flag: String) -> String {
    switch flag {
    case "recent_pain_level_4_or_higher":
        return "Pain reached 4/10 recently"
    case "recent_how_you_felt_very_weak":
        return "Recent session feedback was very weak"
    case "repeated_high_perceived_effort":
        return "Several recent sessions were very hard"
    case "recent_effort_above_plan":
        return "Effort has been higher than planned"
    case "last_full_month_pain_flag":
        return "Pain has shown up across the month"
    case "last_full_month_how_you_felt_very_weak":
        return "Fatigue has been high this month"
    case "low_last_full_month_training_count":
        return "Training consistency was low last month"
    case "sudden_monthly_volume_increase":
        return "Training volume jumped recently"
    case "insufficient_training_history":
        return "Not enough recent training history yet"
    default:
        return flag
            .replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: "averageDeltaLast5", with: "recent effort trend")
            .replacingOccurrences(of: "abovePlanBy2Count", with: "sessions harder than planned")
            .replacingOccurrences(of: "maxPain", with: "highest pain")
    }
}

func humanReadableCoachStatus(_ status: String) -> String {
    switch status {
    case "ahead":
        return "Ahead"
    case "on_track", "building":
        return "On track"
    case "watch", "overreaching":
        return "Watch"
    case "behind", "plateau":
        return "Behind"
    case "needs_recovery", "recovery_needed":
        return "Needs recovery"
    case "insufficient_history":
        return "Learning"
    default:
        return status
            .replacingOccurrences(of: "_", with: " ")
            .capitalized
    }
}

func humanReadableCoachPlanDecision(_ action: String) -> String {
    switch action {
    case "keep_plan":
        return "Keep plan"
    case "gate_intensity":
        return "Gate intensity"
    case "update_plan":
        return "Update plan"
    case "recovery_first":
        return "Recovery first"
    default:
        return action.isEmpty ? "Keep plan" : action
            .replacingOccurrences(of: "_", with: " ")
            .capitalized
    }
}

enum CoachChatRole: String, Codable {
    case user
    case coach
}

enum CoachChatMessageStatus: String, Codable {
    case sending
    case sent
    case failed
}

@Model
final class CoachChatMessage {
    var id: UUID = UUID()
    var createdAt: Date = Date()
    var roleRaw: String = CoachChatRole.user.rawValue
    var text: String = ""
    var statusRaw: String = CoachChatMessageStatus.sent.rawValue
    var evidenceRaw: String = ""
    var memorySummary: String = ""
    var answerKind: String = ""
    /// Suggested next questions, one per line.
    var followUpPromptsRaw: String = ""
    /// False when the proxy answered with its built-in quick answer instead
    /// of the coach model. Older messages default to true.
    var usedModel: Bool = true

    init(
        id: UUID = UUID(),
        createdAt: Date = Date(),
        role: CoachChatRole,
        text: String,
        status: CoachChatMessageStatus = .sent,
        evidence: [String] = [],
        memorySummary: String = "",
        answerKind: String = "",
        followUpPrompts: [String] = [],
        usedModel: Bool = true
    ) {
        self.id = id
        self.createdAt = createdAt
        self.roleRaw = role.rawValue
        self.text = text
        self.statusRaw = status.rawValue
        self.evidenceRaw = evidence.joined(separator: "|")
        self.memorySummary = memorySummary
        self.answerKind = answerKind
        self.followUpPromptsRaw = followUpPrompts.joined(separator: "\n")
        self.usedModel = usedModel
    }

    var role: CoachChatRole {
        get { CoachChatRole(rawValue: roleRaw) ?? .user }
        set { roleRaw = newValue.rawValue }
    }

    var status: CoachChatMessageStatus {
        get { CoachChatMessageStatus(rawValue: statusRaw) ?? .sent }
        set { statusRaw = newValue.rawValue }
    }

    var evidence: [String] {
        get { evidenceRaw.split(separator: "|").map(String.init) }
        set { evidenceRaw = newValue.joined(separator: "|") }
    }

    var followUpPrompts: [String] {
        get { followUpPromptsRaw.split(separator: "\n").map(String.init) }
        set { followUpPromptsRaw = newValue.joined(separator: "\n") }
    }
}

/// Keeping the on-device chat history bounded, retrying a question, and
/// choosing which turns go to the proxy.
enum CoachChatHistory {
    /// Older messages are deleted beyond this; the proxy only reads the last 20 turns.
    static let maxStoredMessages = 200
    static let maxSentTurns = 20

    /// Deletes the oldest messages so at most `limit` remain. Saves only when it deleted something.
    static func prune(in modelContext: ModelContext, keeping limit: Int = maxStoredMessages) throws {
        var newestFirst = FetchDescriptor<CoachChatMessage>(sortBy: [SortDescriptor(\.createdAt, order: .reverse)])
        newestFirst.fetchOffset = limit
        let overflow = try modelContext.fetch(newestFirst)
        guard !overflow.isEmpty else { return }
        for message in overflow {
            modelContext.delete(message)
        }
        try modelContext.save()
    }

    static func clear(in modelContext: ModelContext) throws {
        for message in try modelContext.fetch(FetchDescriptor<CoachChatMessage>()) {
            modelContext.delete(message)
        }
        try modelContext.save()
    }

    /// Readies a failed question for another try: it moves to the end of the
    /// conversation as the same bubble, and the error reply it got is removed.
    static func prepareRetry(of question: CoachChatMessage, in messages: [CoachChatMessage], modelContext: ModelContext, now: Date = Date()) {
        let sorted = messages.sorted { $0.createdAt < $1.createdAt }
        if let index = sorted.firstIndex(where: { $0.id == question.id }),
           sorted.indices.contains(index + 1),
           sorted[index + 1].role == .coach,
           sorted[index + 1].status == .failed {
            modelContext.delete(sorted[index + 1])
        }
        question.status = .sent
        question.createdAt = max(now, (sorted.last?.createdAt ?? now).addingTimeInterval(0.001))
    }

    /// The sent turns the proxy should see, oldest first, ending with `question`.
    /// Failed messages, and questions whose reply failed, are left out.
    static func turns(from messages: [CoachChatMessage], including question: CoachChatMessage) -> [CoachChatTurnRequest] {
        var combined = messages.filter { $0.id != question.id }
        combined.append(question)
        let sorted = combined.sorted { $0.createdAt < $1.createdAt }
        let sentMessages = sorted.enumerated().compactMap { index, message -> CoachChatMessage? in
            guard message.status == .sent else { return nil }
            if message.role == .user,
               sorted.indices.contains(index + 1),
               sorted[index + 1].role == .coach,
               sorted[index + 1].status == .failed {
                return nil
            }
            return message
        }

        return sentMessages
            .suffix(maxSentTurns)
            .map {
                CoachChatTurnRequest(
                    role: $0.role.rawValue,
                    text: $0.text,
                    createdAt: $0.createdAt
                )
            }
    }
}

/// One step of a run, the same for the coach, the app and the watch.
struct RunStep: Codable, Equatable {
    /// "warmup", "run", "work", "stride", "recover" or "cooldown".
    var kind: String
    var meters: Int
    /// Set when the watch ends the step on time; `meters` is an estimate then.
    var seconds: Int? = nil
}

/// One leg of a structured run, or one kilometre of a steady one, as the watch measured it.
struct RunLap: Codable, Equatable {
    /// The same kinds as `RunStep`; a kilometre is a "run".
    var kind: String
    var meters: Int
    var seconds: Double
    /// 0 when the watch had no heart rate.
    var averageHr: Int
}

@Model
final class RaceGoal {
    var id: UUID = UUID()
    var name: String = ""
    /// The moment that was picked. On a trip it can fall on another day, so
    /// everything else goes by `day`.
    private var raceDate: Date = Date()
    /// The day that was chosen, "2027-05-15". Empty for a race from before the app kept it.
    var chosenDay: String = ""
    var distanceKm: Double = 0
    var elevationGainM: Int = 0
    var baselineWeeklyKm: Double = 0
    var longestRecentRunKm: Double = 0
    /// Finish time to reach over the race distance; 0 when there is none.
    var goalSeconds: Int = 0
    /// What the athlete runs over that distance now; 0 when unknown.
    var currentSeconds: Int = 0
    /// The day the current time was run; nil while it is an estimate.
    var currentMeasuredAt: Date? = nil
    var createdAt: Date = Date()

    init(
        id: UUID = UUID(),
        name: String = "",
        raceDate: Date = Date(),
        distanceKm: Double = 0,
        elevationGainM: Int = 0,
        baselineWeeklyKm: Double = 0,
        longestRecentRunKm: Double = 0,
        goalSeconds: Int = 0,
        currentSeconds: Int = 0,
        currentMeasuredAt: Date? = nil,
        createdAt: Date = Date(),
        calendar: Calendar = .current
    ) {
        self.id = id
        self.name = name
        self.raceDate = raceDate
        self.chosenDay = calendar.text(of: raceDate)
        self.distanceKm = distanceKm
        self.elevationGainM = elevationGainM
        self.baselineWeeklyKm = baselineWeeklyKm
        self.longestRecentRunKm = longestRecentRunKm
        self.goalSeconds = goalSeconds
        self.currentSeconds = currentSeconds
        self.currentMeasuredAt = currentMeasuredAt
        self.createdAt = createdAt
    }

    /// The start of race day: the day that was chosen, wherever the athlete is now.
    func day(calendar: Calendar = .current) -> Date {
        calendar.day(chosenDay) ?? calendar.startOfDay(for: raceDate)
    }

    func setDay(_ date: Date, calendar: Calendar = .current) {
        raceDate = date
        chosenDay = calendar.text(of: date)
    }

    /// Races up to 10 km are about speed: they carry a time now and a goal
    /// time (SPEED_GOAL in the proxy).
    static let maxSpeedDistanceKm = 10.0

    var isSpeedGoal: Bool { distanceKm > 0 && distanceKm <= Self.maxSpeedDistanceKm }

    /// The time over this distance for every second over 5 km (Riegel).
    var timeFactorFrom5K: Double { pow(distanceKm / 5, 1.06) }
}

@Model
final class RunLog {
    /// Sentinel sessionId for runs imported from Garmin that match no planned
    /// session: real training history attached to no workout. Session joins
    /// simply find nothing for it.
    static let unattachedSessionId = UUID(uuidString: "00000000-0000-0000-0000-000000000000")!

    var id: UUID = UUID()
    var sessionId: UUID = UUID()
    var completedAt: Date = Date()
    var distanceKm: Double = 0
    var movingSeconds: Int = 0
    var elevationGainM: Int = 0
    var elevationLossM: Int = 0
    var averageHr: Int = 0
    var averagePaceSecPerKm: Int = 0
    var rpe: Int = 0                // 0 when nobody rated the run
    var feelScore: Int = 0          // 1 very weak ... 5 very strong; read it as `ratedFeel`
    var notes: String = ""
    var garminActivityId: String = ""
    var sourceRaw: String = RunLogSource.garmin.rawValue
    var needsConfirmation: Bool = false
    /// The athlete changed the rating in the app, so Garmin's no longer counts.
    var ratedInApp: Bool = false
    /// The run's laps as JSON (`[RunLap]`); nil when the watch sent none.
    var lapsData: Data? = nil
    /// The time of the 5 km inside a timed 5K; 0 for every other run.
    var testSeconds: Int = 0

    init(
        id: UUID = UUID(),
        sessionId: UUID = UUID(),
        completedAt: Date = Date(),
        distanceKm: Double = 0,
        movingSeconds: Int = 0,
        elevationGainM: Int = 0,
        elevationLossM: Int = 0,
        averageHr: Int = 0,
        averagePaceSecPerKm: Int = 0,
        rpe: Int = 0,
        feelScore: Int = 0,
        notes: String = "",
        garminActivityId: String = "",
        source: RunLogSource = .garmin,
        needsConfirmation: Bool = false,
        laps: [RunLap] = []
    ) {
        self.id = id
        self.sessionId = sessionId
        self.completedAt = completedAt
        self.distanceKm = distanceKm
        self.movingSeconds = movingSeconds
        self.elevationGainM = elevationGainM
        self.elevationLossM = elevationLossM
        self.averageHr = averageHr
        self.averagePaceSecPerKm = averagePaceSecPerKm
        self.rpe = rpe
        self.feelScore = feelScore
        self.notes = notes
        self.garminActivityId = garminActivityId
        self.sourceRaw = source.rawValue
        self.needsConfirmation = needsConfirmation
        self.laps = laps
    }

    var source: RunLogSource { RunLogSource(rawValue: sourceRaw) ?? .garmin }
    /// The feel somebody chose, nil when nobody did. Older logs also start at 3.
    var ratedFeel: Int? { feelScore > 0 && (rpe > 0 || feelScore != 3) ? feelScore : nil }
    var laps: [RunLap] {
        get { lapsData.flatMap { try? JSONDecoder().decode([RunLap].self, from: $0) } ?? [] }
        set { lapsData = newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue) }
    }
}

@Model
final class GarminDailySnapshot {
    var id: UUID = UUID()
    var date: Date = Date()          // startOfDay
    var sleepScore: Int = 0
    var sleepSeconds: Int = 0
    var hrvStatus: String = ""
    var hrvMs: Int = 0
    var bodyBattery: Int = 0
    var trainingReadiness: Int = 0
    var restingHr: Int = 0
    var fetchedAt: Date = Date()

    init(
        id: UUID = UUID(),
        date: Date = Date(),
        sleepScore: Int = 0,
        sleepSeconds: Int = 0,
        hrvStatus: String = "",
        hrvMs: Int = 0,
        bodyBattery: Int = 0,
        trainingReadiness: Int = 0,
        restingHr: Int = 0,
        fetchedAt: Date = Date()
    ) {
        self.id = id
        self.date = date
        self.sleepScore = sleepScore
        self.sleepSeconds = sleepSeconds
        self.hrvStatus = hrvStatus
        self.hrvMs = hrvMs
        self.bodyBattery = bodyBattery
        self.trainingReadiness = trainingReadiness
        self.restingHr = restingHr
        self.fetchedAt = fetchedAt
    }
}
