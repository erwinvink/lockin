import SwiftData
import SwiftUI

struct RootView: View {
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \UserProfile.createdAt) private var profiles: [UserProfile]
    @AppStorage(ModelContainerFactory.recoveredStoreBackupKey) private var recoveredStoreBackupPath = ""
    @State private var showsOpening = OpeningView.isShownAtLaunch
    #if DEBUG
    @State private var didSeedPreviewData = false
    #endif

    var body: some View {
        ZStack {
            AppTheme.background.ignoresSafeArea()
            if let profile = profiles.first {
                AppShellView(profile: profile)
                    .modifier(CurrentDayModifier())
            } else {
                OnboardingView()
            }
            if showsOpening {
                OpeningView()
                    .transition(.opacity)
                    .zIndex(1)
            }
        }
        .statusBarHidden(showsOpening)
        .task {
            try? await Task.sleep(for: OpeningView.duration)
            withAnimation(.easeOut(duration: 0.3)) { showsOpening = false }
        }
        .foregroundStyle(AppTheme.text)
        .font(.lockinBody)
        // Trailhead is a light-only visual identity: forcing the scheme keeps
        // system chrome (alerts, sheets, keyboard, glass tab bar) on the same
        // snow ground when the phone is in dark mode.
        .preferredColorScheme(.light)
        .alert("Your training data couldn't be opened", isPresented: Binding(
            get: { !recoveredStoreBackupPath.isEmpty },
            set: { if !$0 { recoveredStoreBackupPath = "" } }
        )) {
            Button("OK", role: .cancel) { recoveredStoreBackupPath = "" }
        } message: {
            Text("Groove started with an empty store so it doesn't crash. The old data was kept as a backup on this iPhone: \(recoveredStoreBackupPath)")
        }
        .task {
            #if DEBUG
            seedPreviewDataIfRequested()
            #endif
        }
    }

    #if DEBUG
    private func seedPreviewDataIfRequested() {
        let arguments = ProcessInfo.processInfo.arguments
        guard !didSeedPreviewData,
              arguments.contains("UITesting"),
              arguments.contains("SeedTwoWeeksActivity")
        else { return }

        didSeedPreviewData = true
        try? seedTwoWeekActivityPreview(in: modelContext)
        if arguments.contains("SeedSpeedGoal") {
            try? seedSpeedGoalPreview(in: modelContext, sprintsToday: arguments.contains("SeedSprintsToday"))
        }
        if arguments.contains("SeedMonthsOfTraining") {
            try? seedMonthsOfTraining(in: modelContext)
        }
        if arguments.contains("SeedHalfYear") {
            try? seedHalfYear(in: modelContext)
        }
    }
    #endif
}

#if DEBUG
/// On top of the two weeks: the 5K goal, repetitions today, an easy run with
/// strides in two days and a steady one in four, a 5K test yesterday that still
/// needs its time, and
/// sprints from three days ago as Garmin sends them, with the athlete's
/// rating and the laps. With `sprintsToday` they are the run that was just
/// finished, and nothing else is left for today.
func seedSpeedGoalPreview(
    in modelContext: ModelContext, sprintsToday: Bool = false, now: Date = Date(), calendar: Calendar = .current
) throws {
    if let goal = try modelContext.fetch(FetchDescriptor<RaceGoal>()).first {
        PlanInputs().apply(to: goal)
    }
    let yesterday = calendar.date(byAdding: .day, value: -1, to: now) ?? now
    let test = WorkoutSession(
        scheduledDate: yesterday, title: "5K test", weekIndex: 2, focus: .mixed, status: .completed,
        summary: "AI: Timed 5K after an easy warm-up.", estimatedDurationMinutes: 50, discipline: .running,
        runKind: .intervals, plannedDistanceKm: 8, runZone: "Best effort",
        runSteps: [RunStep(kind: "warmup", meters: 2_000), RunStep(kind: "work", meters: 5_000), RunStep(kind: "cooldown", meters: 1_000)]
    )
    modelContext.insert(test)
    modelContext.insert(RunLog(sessionId: test.id, completedAt: yesterday, distanceKm: 8.1, movingSeconds: 2_950, averageHr: 168, averagePaceSecPerKm: 364))
    let sprintDay = sprintsToday ? now : calendar.date(byAdding: .day, value: -3, to: now) ?? now
    let sprints = WorkoutSession(
        scheduledDate: sprintDay, title: "6 × 100 m relaxed", weekIndex: 1, focus: .mixed, status: .completed,
        summary: "AI: Short and smooth, with full recovery.", estimatedDurationMinutes: 28, discipline: .running,
        runKind: .intervals, plannedDistanceKm: 3.4, runTargetType: .pace, runTargetLow: 240, runTargetHigh: 260,
        runSteps: [RunStep(kind: "warmup", meters: 1_200)]
            + Array(repeating: [RunStep(kind: "work", meters: 100), RunStep(kind: "recover", meters: 100)], count: 6).flatMap { $0 }.dropLast()
            + [RunStep(kind: "cooldown", meters: 1_100)]
    )
    modelContext.insert(sprints)
    let jog = RunLap(kind: "recover", meters: 104, seconds: 52, averageHr: 150)
    let sprintLaps = zip([100, 104, 101, 106, 100, 103], [22.6, 24.1, 23.4, 24.8, 23.0, 23.9]).flatMap { meters, seconds in
        [RunLap(kind: "work", meters: meters, seconds: seconds, averageHr: 156), jog]
    }.dropLast()
    modelContext.insert(RunLog(
        sessionId: sprints.id, completedAt: sprintDay, distanceKm: 3.4, movingSeconds: 1_352, averageHr: 148,
        averagePaceSecPerKm: 398, rpe: 8, feelScore: 2, garminActivityId: "preview-sprints",
        laps: [RunLap(kind: "warmup", meters: 1_200, seconds: 470, averageHr: 134)] + sprintLaps
            + [RunLap(kind: "cooldown", meters: 1_060, seconds: 480, averageHr: 144)]
    ))
    if sprintsToday {
        for session in try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        where session.status == .planned && calendar.isDate(session.scheduledDate, inSameDayAs: now) {
            session.status = .completed
        }
        for log in try modelContext.fetch(FetchDescriptor<RunLog>()) where log.garminActivityId == "preview-easy-run" {
            log.completedAt = calendar.startOfDay(for: now)
        }
        try modelContext.save()
        return
    }
    let repetition = [RunStep(kind: "work", meters: 400), RunStep(kind: "recover", meters: 200)]
    let steps = [RunStep(kind: "warmup", meters: 1_500)]
        + Array(repeating: repetition, count: 6).flatMap { $0 }.dropLast()
        + [RunStep(kind: "cooldown", meters: 1_100)]
    modelContext.insert(WorkoutSession(
        scheduledDate: now, title: "5K-effort repeats", weekIndex: 2, focus: .mixed,
        summary: "AI: Get your legs used to 5K effort without carrying fatigue into Saturday.",
        estimatedDurationMinutes: 40, discipline: .running, runKind: .intervals, plannedDistanceKm: 6,
        runTargetType: .pace, runTargetLow: 325, runTargetHigh: 335, runZone: "5K effort", runSteps: steps,
        coachNotes: "Use a flat, predictable surface. Accelerate smoothly and stay relaxed through the shoulders.\nJog gently between efforts. Stop while the last one still looks like the first."
    ))
    let stride = [RunStep(kind: "stride", meters: 50, seconds: 20), RunStep(kind: "recover", meters: 200, seconds: 80)]
    modelContext.insert(WorkoutSession(
        scheduledDate: calendar.date(byAdding: .day, value: 2, to: now) ?? now, title: "Easy run with strides", weekIndex: 2, focus: .mixed,
        summary: "AI: Add easy volume and keep your stride quick.",
        estimatedDurationMinutes: 24, discipline: .running, runKind: .easy, plannedDistanceKm: 3.5,
        runTargetType: .pace, runTargetLow: 390, runTargetHigh: 430, runZone: "Zone 2",
        runSteps: [RunStep(kind: "run", meters: 2_000)] + Array(repeating: stride, count: 4).flatMap { $0 }.dropLast() + [RunStep(kind: "run", meters: 700)],
        coachNotes: "Keep the easy running conversational.\nBuild up smoothly into each stride, stay tall and relaxed, and ease off before you strain."
    ))
    modelContext.insert(WorkoutSession(
        scheduledDate: calendar.date(byAdding: .day, value: 4, to: now) ?? now, title: "Long easy run", weekIndex: 2, focus: .mixed,
        summary: "AI: Build endurance at a pace you can talk at.",
        estimatedDurationMinutes: 82, discipline: .running, runKind: .long, plannedDistanceKm: 12,
        runTargetType: .pace, runTargetLow: 390, runTargetHigh: 430, runZone: "Zone 2",
        runSteps: [RunStep(kind: "run", meters: 12_000)]
    ))
    try modelContext.save()
}

/// Before the two weeks: eighteen more of the same plan, running and strength,
/// with a test every six weeks, a missed session now and then but never a test,
/// a week off, and some runs outside the plan.
func seedMonthsOfTraining(in modelContext: ModelContext, now: Date = Date(), calendar: Calendar = .current) throws {
    func strength(_ focus: SessionFocus, _ title: String, on day: Date, week: Int, status: SessionStatus) {
        let isTest = week % 6 == 0
        let session = insertPreviewSession(
            date: day, title: title, weekIndex: 0, focus: focus, status: status, scoreImpact: 0,
            summary: "AI: Strict work from the generated week.", pullTarget: 5, pushTarget: 18, plankTarget: 60, plannedRPE: isTest ? 10 : 7, in: modelContext
        )
        guard status == .completed else { return }
        modelContext.insert(PerformanceLog(
            sessionId: session.id, completedAt: day,
            pullUps: 12 - week / 3 + (isTest ? 3 : 0), pushUps: 40 - week + (isTest ? 8 : 0), plankSeconds: 150 - week * 4 + (isTest ? 30 : 0),
            loggedPullUps: focus == .pull, loggedPushUps: focus == .push, loggedPlankSeconds: focus == .core,
            rpe: isTest ? 10 : 6 + week % 3, plannedRPE: isTest ? 10 : 7, painLevel: 0, fatigueLevel: 5, notes: ""
        ))
    }
    func run(_ kind: RunKind?, _ title: String, km: Double, pace: Int, on day: Date, status: SessionStatus = .completed) {
        var sessionId = RunLog.unattachedSessionId
        if let kind {
            let session = WorkoutSession(
                scheduledDate: day, title: title, weekIndex: 0, focus: .mixed, status: status,
                summary: "AI: From the generated running week.", estimatedDurationMinutes: Int(km) * pace / 60, discipline: .running,
                runKind: kind, plannedDistanceKm: km, runTargetType: .pace, runTargetLow: pace - 15, runTargetHigh: pace + 15
            )
            modelContext.insert(session)
            sessionId = session.id
        }
        guard status == .completed else { return }
        let laps = kind == .intervals
            ? [RunLap(kind: "warmup", meters: 1_600, seconds: 620, averageHr: 132)]
                + Array(repeating: [RunLap(kind: "work", meters: 400, seconds: 88, averageHr: 170), RunLap(kind: "recover", meters: 200, seconds: 80, averageHr: 150)], count: 6).flatMap { $0 }
                + [RunLap(kind: "cooldown", meters: 1_200, seconds: 480, averageHr: 140)]
            : (0..<Int(km)).map { RunLap(kind: "run", meters: 1_000, seconds: Double(pace + ($0 % 3) * 4), averageHr: 138 + $0) }
        modelContext.insert(RunLog(
            sessionId: sessionId, completedAt: day, distanceKm: km, movingSeconds: Int(km) * pace, averageHr: 146, averagePaceSecPerKm: pace,
            rpe: 5, feelScore: 3, garminActivityId: "preview-\(day.timeIntervalSince1970)", source: .garmin, laps: laps
        ))
    }

    for offset in -140 ... -15 where !(63..<70).contains(-offset) {
        guard let day = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: now)) else { continue }
        let week = -offset / 7
        let status: SessionStatus = offset % 11 == 0 && week % 6 != 0 ? .missed : .completed
        switch calendar.component(.weekday, from: day) {
        case 1 where week % 3 == 0: run(nil, "", km: 5.2, pace: 400, on: day)
        case 2: strength(.pull, "Pull strength", on: day, week: week, status: status)
        case 3: run(.intervals, "6 × 400 m", km: 6.4, pace: 380, on: day, status: status)
        case 4: strength(.push, "Push volume", on: day, week: week, status: status)
        case 5:
            run(.easy, "Easy Run", km: 7, pace: 395, on: day)
            strength(.core, "Core control", on: day, week: week, status: status)
        case 7: run(.long, "Long Run", km: Double(18 - week / 3), pace: 405, on: day, status: status)
        default: break
        }
    }
    try modelContext.fetch(FetchDescriptor<UserProfile>()).first?.planBlockStartedAt = calendar.date(byAdding: .day, value: -140, to: now) ?? now
    let firstTimed5K = calendar.date(byAdding: .day, value: -80, to: now) ?? now
    let timed = RunLog(sessionId: RunLog.unattachedSessionId, completedAt: firstTimed5K, distanceKm: 8, movingSeconds: 3_010, garminActivityId: "preview-timed-5k")
    timed.testSeconds = 1_790
    modelContext.insert(timed)
    // The plan reaches six days ahead, on most days into next week.
    if let day = calendar.date(byAdding: .day, value: 6, to: calendar.startOfDay(for: now)) {
        run(.easy, "Easy Run", km: 8, pace: 395, on: day, status: .planned)
        strength(.push, "Push volume", on: day, week: 0, status: .planned)
    }
    try modelContext.save()
}

/// For the 5K goal: a half year from this week on as the coach writes it, a
/// timed 5K in its third week, and a sketch of the weeks after the plan.
func seedHalfYear(in modelContext: ModelContext, now: Date = Date(), calendar: Calendar = .current) throws {
    guard let profile = try modelContext.fetch(FetchDescriptor<UserProfile>()).first,
          let goal = try modelContext.fetch(FetchDescriptor<RaceGoal>()).first else { return }
    let monday = calendar.monday(of: now)
    func day(_ offset: Int) -> String { calendar.text(of: calendar.date(byAdding: .day, value: offset, to: monday) ?? monday) }
    func about(_ most: Double, _ share: Double, step: Double) -> SeasonOutline.Amount {
        .init(low: (most * share * 0.84 / step).rounded() * step, high: (most * share / step).rounded() * step)
    }

    func hard(_ effort: String, _ repeats: [Int], of meters: Int) -> [[SeasonOutline.HardRun]] {
        repeats.map { [.init(effort: effort, repeats: $0, meters: meters, seconds: 0)] }
    }
    // The weeks of every block, the hard runs of its building weeks, and what it aims at for running, pull-ups, push-ups and the plank.
    let blocks: [(
        weeks: Int, hardRuns: [[SeasonOutline.HardRun]], focus: String, strength: SeasonOutline.Choice.Focus, leads: String, running: String, strengthText: String, ready: String
    )] = [
        (3, hard("fast", [6, 8], of: 100), "aerobic_base", .init(pullUps: "strength", pushUps: "hold", plankSeconds: "hold"), "running_distance",
         "Easy kilometres first, so your legs can carry the faster weeks that follow.",
         "Few reps, full rests: every pull-up slow and clean before there are more of them.",
         "Four runs a week feel normal, and your timed 5K is done."),
        (4, hard("threshold", [3, 4, 5], of: 1_000), "threshold", .init(pullUps: "strength", pushUps: "volume", plankSeconds: "hold"), "running_distance",
         "One run a week at a pace you can just hold for an hour, the rest easy.",
         "Pull-ups stay heavy. Push-ups get more sets on two days.",
         "The hard run feels steady to the last minute."),
        (4, hard("five_k", [6, 8, 10], of: 400), "speed", .init(pullUps: "volume", pushUps: "density", plankSeconds: "volume"), "running_speed",
         "Shorter and faster repetitions, so 5K pace starts to feel normal.",
         "More pull-ups in smaller sets. Push-ups with shorter rests.",
         "Your timed 5K is faster than the first one."),
        (4, hard("fast", [8, 10, 12], of: 200), "aerobic_base", .init(pullUps: "strength", pushUps: "volume", plankSeconds: "long_sets"), "pull_ups",
         "Easy distance again, a little more than in January.",
         "Pull-ups come first in every session, with the longest rests.",
         "Your best set of pull-ups has two more reps."),
        (4, hard("threshold", [3, 4, 5], of: 1_600), "threshold", .init(pullUps: "volume", pushUps: "long_sets", plankSeconds: "hold"), "running_distance",
         "The longer hard run is back, now with more easy kilometres around it.",
         "One long set of push-ups a week, close to your best.",
         "You run five times a week without heavy legs."),
        (4, zip(hard("five_k", [4, 5, 6], of: 1_000), hard("fast", [6, 6, 8], of: 200)).map { $0 + $1 }, "speed", .init(pullUps: "density", pushUps: "long_sets", plankSeconds: "volume"), "running_speed",
         "Fast repetitions at 5K pace and a lighter week before you race the clock.",
         "Shorter rests between pull-ups, long sets of push-ups.",
         "You have a new 5K time."),
        (3, hard("fast", [10, 12], of: 200), "aerobic_base", .init(pullUps: "strength", pushUps: "volume", plankSeconds: "hold"), "running_distance",
         "Easy running while your legs take in the fast weeks.",
         "Back to slow, strong pull-ups at a higher level.",
         "")
    ]
    var weeks: [SeasonOutline.Week] = []
    for block in blocks {
        for index in 0..<block.weeks {
            let number = weeks.count
            let isEasier = index == block.weeks - 1
            let isTimed = isEasier && [2, 10, 22].contains(number)
            let growth = Double(number)
            let share = isTimed ? 0.8 : isEasier ? 0.65 : 1
            let hardest = block.hardRuns.last?.first
            let hardRuns = isTimed ? [] : isEasier ? hardest.map { [.init(effort: $0.effort, repeats: ($0.repeats + 1) / 2, meters: $0.meters, seconds: 0)] } ?? [] : block.hardRuns[index]
            var events: [SeasonOutline.Event] = isTimed ? [.init(kind: SketchDay.timedFiveK, date: day(number * 7 + 5))] : []
            if [7, 15, 23].contains(number) {
                events.append(.init(kind: "strength_test", metrics: ["pullUps", "pushUps", "plankSeconds"]))
            }
            weeks.append(.init(
                monday: day(number * 7), kind: isEasier ? "easier" : "loading", focus: isTimed && block.focus == "speed" ? "test" : block.focus,
                events: events, km: about(50 + growth * 0.8, share, step: 1), longestRunKm: isTimed ? nil : ((16 + growth * 0.2) * share).rounded(),
                runs: number < 15 ? 4 : 5, hardRuns: hardRuns, hardKm: Double(hardRuns.reduce(0) { $0 + $1.repeats * $1.meters }) / 1_000,
                pullUps: about(30 + growth * 1.1, isEasier ? 0.65 : 1, step: 1), pushUps: about(175 + growth * 7, isEasier ? 0.65 : 1, step: 5),
                plankSeconds: about(290 + growth * 11, isEasier ? 0.65 : 1, step: 10)
            ))
        }
    }
    var first = 0
    let outline = SeasonOutline(
        writtenOn: calendar.text(of: now),
        basis: .init(race: .init(day: goal.chosenDay, distanceKm: goal.distanceKm)),
        summary: "Distance comes first, then a longer hard pace, then speed. You go through these three twice, with more distance the second time. Pull-ups and push-ups take turns beside it.",
        whatChanged: "",
        later: "The second half of the year goes the same way from a higher level, with more running at 5K pace.",
        assumptions: ["You keep your running and strength days."],
        expectations: .init(
            raceSeconds: .init(note: "Your first timed 5K will tell."),
            pullUps: .init(low: 9, high: 13, note: "Two or three more reps with every block that puts them first."),
            pushUps: .init(low: 40, high: 55, note: "From your last sets and more work every week."),
            plankSeconds: .init(note: "You have not held it to the end yet.")
        ),
        usualWeekKm: .init(low: 45, high: 70),
        evidence: [
            .init(text: "Runners at your goal time run 45 to 70 km a week, so your distance grows in every part.", sources: [
                .init(title: "Plan for a 5K under 18 minutes", url: "https://www.trainingpeaks.com/training-plans/running/5km/tp-342808/sub-18-minute-5k-plan-km")
            ]),
            .init(text: "Plans for runners at your distance have one or two hard runs a week and add a repetition every other week.", sources: [
                .init(title: "Intermediate 5K Training Plan", url: "https://www.halhigdon.com/training-programs/5k-training/intermediate-5k/"),
                .init(title: "5K training, level two", url: "https://www.baa.org/wp-content/uploads/docs/2018-06/5k_Level_2.pdf")
            ])
        ],
        weeks: weeks,
        blocks: blocks.map { block in
            defer { first += block.weeks }
            return .init(from: day(first * 7), to: day((first + block.weeks - 1) * 7), choice: .init(
                leads: block.leads, runningPurpose: block.running, strengthPurpose: block.strengthText, readyWhen: block.ready, strengthFocus: block.strength
            ))
        }
    )
    // Tuesday, Thursday, Saturday and Sunday to run; Monday, Wednesday and Friday for strength.
    let sketch: [SketchDay] = (0..<35).compactMap { offset in
        switch offset % 7 {
        case 1: .init(date: day(offset), run: "easy")
        // The week of the timed 5K has no other hard run.
        case 3: weeks[offset / 7].hardRuns?.first.map { .init(date: day(offset), run: "quality", hardRun: $0) } ?? .init(date: day(offset), run: "easy")
        case 5: .init(date: day(offset), run: offset == 19 ? SketchDay.timedFiveK : "long")
        case 6: .init(date: day(offset), run: "easy")
        default: .init(date: day(offset), strength: true)
        }
    }
    profile.season = SeasonPlan(outline: outline, sketch: sketch)
    try modelContext.save()
}

func seedTwoWeekActivityPreview(in modelContext: ModelContext, now: Date = Date(), calendar: Calendar = .current) throws {
    try wipeAllData(in: modelContext)

    let startOfToday = calendar.startOfDay(for: now)
    func day(_ offset: Int, hour: Int = 9) -> Date {
        let date = calendar.date(byAdding: .day, value: offset, to: startOfToday) ?? startOfToday
        return calendar.date(byAdding: .hour, value: hour, to: date) ?? date
    }

    let profile = UserProfile(
        createdAt: day(-15),
        name: LockinCurrentUser.displayName,
        targetDate: calendar.date(byAdding: .year, value: 1, to: now) ?? now,
        weeklySessions: 4,
        trainingDays: [.monday, .wednesday, .friday, .saturday],
        equipment: [.pullUpBar, .resistanceBand, .yogaMat],
        baselinePullUps: 5,
        baselinePushUps: 20,
        baselinePlankSeconds: 60,
        goalPullUps: 50,
        goalPushUps: 100,
        goalPlankSeconds: 300,
        strictFormAccepted: true,
        painNotes: "Keep shoulders warm before pull work."
    )
    modelContext.insert(profile)
    profile.runningDays = [.tuesday, .thursday, .saturday]
    profile.longRunDay = .saturday

    let rank = RankState()
    modelContext.insert(rank)

    let completedSeed: [(offset: Int, title: String, focus: SessionFocus, pullUps: Int, pushUps: Int, plank: Int, plannedRPE: Int, rpe: Int, pain: Int, fatigue: Int, notes: String)] = [
        (-14, "Pull Baseline Build", .pull, 5, 20, 60, 7, 7, 0, 5, "Clean reps. Grip felt solid."),
        (-12, "Push Volume", .push, 5, 22, 65, 8, 7, 0, 5, "Push-ups moved easier than expected."),
        (-11, "Core Control", .core, 5, 22, 72, 6, 8, 0, 6, "Plank stayed strict."),
        (-7, "Recovery Deload", .recovery, 6, 22, 72, 4, 5, 4, 8, "Shoulder felt cranky, kept it light."),
        (-5, "Pull Capacity", .pull, 7, 24, 78, 7, 8, 0, 5, "First set had more pop."),
        (-4, "Mixed Support", .mixed, 7, 26, 88, 7, 7, 0, 5, "Smooth circuit. No pain."),
        (-2, "Push + Core", .push, 8, 28, 95, 6, 8, 0, 6, "Good session, little tired after work.")
    ]

    _ = insertPreviewSession(
        date: day(-9),
        title: "Mixed Session",
        weekIndex: 1,
        focus: .mixed,
        status: .missed,
        scoreImpact: ScoreOutcome.missed.consistencyDelta,
        summary: "AI: Missed because the day got away. Counted as a missed training, not extra volume.",
        pullTarget: 5,
        pushTarget: 18,
        plankTarget: 55,
        in: modelContext
    )

    var latestLogID: UUID?
    for (index, seed) in completedSeed.enumerated() {
        let status: SessionStatus = seed.pain >= 4 || seed.fatigue >= 9 ? .deload : .completed
        let session = insertPreviewSession(
            date: day(seed.offset),
            title: seed.title,
            weekIndex: index < 3 ? 0 : 1,
            focus: seed.focus,
            status: status,
            scoreImpact: 0,
            summary: status == .deload ? "AI: Deloaded from readiness signal." : "AI: Completed strict work from generated week.",
            pullTarget: max(1, seed.pullUps - 1),
            pushTarget: max(3, seed.pushUps - 4),
            plankTarget: max(20, seed.plank - 12),
            plannedRPE: seed.plannedRPE,
            in: modelContext
        )
        let log = PerformanceLog(
            sessionId: session.id,
            completedAt: day(seed.offset, hour: 19),
            pullUps: seed.pullUps,
            pushUps: seed.pushUps,
            plankSeconds: seed.plank,
            rpe: seed.rpe,
            plannedRPE: session.plannedEffortTargetRPE,
            plannedEffortLabelAtLog: session.plannedEffortLabel,
            plannedEffortReasonAtLog: session.plannedEffortReason,
            painLevel: seed.pain,
            fatigueLevel: seed.fatigue,
            notes: seed.notes
        )
        modelContext.insert(log)
        latestLogID = log.id

        let outcome = ScoreOutcome.finished(rpe: seed.rpe, painLevel: seed.pain, fatigueLevel: seed.fatigue)
        session.scoreImpact = outcome.consistencyDelta
        applyScoreOutcome(outcome, to: rank)

        if index == 2 {
            applyScoreOutcome(.missed, to: rank)
        }
    }

    _ = insertPreviewSession(
        date: day(0),
        title: "Today Simulation",
        weekIndex: 2,
        focus: .mixed,
        status: .planned,
        scoreImpact: 0,
        summary: "AI: Today preview session for simulation. Log this one from Today.",
        pullTarget: 4,
        pushTarget: 24,
        plankTarget: 85,
        plannedRPE: 5,
        in: modelContext
    )

    _ = insertPreviewSession(
        date: day(2),
        title: "Pull Capacity",
        weekIndex: 2,
        focus: .pull,
        status: .planned,
        scoreImpact: 0,
        summary: "AI: Future open pull session. Today stays untouched.",
        pullTarget: 4,
        pushTarget: 22,
        plankTarget: 75,
        in: modelContext
    )
    _ = insertPreviewSession(
        date: day(3),
        title: "Core Control",
        weekIndex: 2,
        focus: .core,
        status: .planned,
        scoreImpact: 0,
        summary: "AI: Future open core session. Today stays untouched.",
        pullTarget: 4,
        pushTarget: 22,
        plankTarget: 80,
        in: modelContext
    )

    modelContext.insert(RaceGoal(
        name: "Eiger Ultra 51K",
        raceDate: calendar.date(byAdding: .weekOfYear, value: 14, to: startOfToday) ?? startOfToday,
        distanceKm: 51,
        elevationGainM: 3100,
        baselineWeeklyKm: 35,
        longestRecentRunKm: 16.4,
        createdAt: day(-15)
    ))

    modelContext.insert(GarminDailySnapshot(
        date: calendar.date(byAdding: .day, value: -1, to: startOfToday) ?? startOfToday,
        sleepScore: 82,
        sleepSeconds: 27_000,
        hrvStatus: "BALANCED",
        hrvMs: 52,
        bodyBattery: 61,
        trainingReadiness: 74,
        restingHr: 47,
        fetchedAt: day(0, hour: 7)
    ))

    let easyRun = WorkoutSession(
        scheduledDate: day(-6, hour: 7),
        title: "Easy Run",
        weekIndex: 1,
        focus: .mixed,
        status: .completed,
        summary: "AI: Easy aerobic run from the generated running week.",
        estimatedDurationMinutes: 55,
        discipline: .running,
        runKind: .easy,
        plannedDistanceKm: 8,
        plannedElevationM: 100,
        runTargetType: .pace,
        runTargetLow: 360,
        runTargetHigh: 390,
        runZone: "Z2"
    )
    modelContext.insert(easyRun)
    modelContext.insert(RunLog(
        sessionId: easyRun.id,
        completedAt: day(-6, hour: 8),
        distanceKm: 8.2,
        movingSeconds: 52 * 60,
        elevationGainM: 120,
        averageHr: 142,
        averagePaceSecPerKm: 380,
        rpe: 5,
        feelScore: 3,
        notes: "Legs felt easy after the rest day.",
        needsConfirmation: false
    ))

    let longRun = WorkoutSession(
        scheduledDate: day(-2, hour: 8),
        title: "Long Run",
        weekIndex: 1,
        focus: .mixed,
        status: .completed,
        summary: "AI: Long endurance run with steady climbing.",
        estimatedDurationMinutes: 110,
        discipline: .running,
        runKind: .long,
        plannedDistanceKm: 16,
        plannedElevationM: 400,
        runTargetType: .hr,
        runTargetLow: 130,
        runTargetHigh: 150,
        runZone: "Z2"
    )
    modelContext.insert(longRun)
    modelContext.insert(RunLog(
        sessionId: longRun.id,
        completedAt: day(-2, hour: 10),
        distanceKm: 16.4,
        movingSeconds: 108 * 60,
        elevationGainM: 420,
        averageHr: 149,
        averagePaceSecPerKm: 395,
        rpe: 6,
        feelScore: 4,
        notes: "Strong long run. Fueling every 40 minutes worked.",
        garminActivityId: "preview-long-run",
        source: .garmin,
        needsConfirmation: false,
        laps: [408, 402, 399, 396, 394, 391, 393, 397, 412, 421, 402, 390, 384, 381, 377, 375, 158].enumerated().map { index, seconds in
            RunLap(kind: "run", meters: index < 16 ? 1_000 : 400, seconds: seconds, averageHr: 141 + index)
        }
    ))

    let upcomingEasyRun = WorkoutSession(
        scheduledDate: day(0, hour: 7),
        title: "Easy Run",
        weekIndex: 2,
        focus: .mixed,
        status: .completed,
        summary: "AI: Easy aerobic volume ahead of the weekend long run.",
        estimatedDurationMinutes: 75,
        discipline: .running,
        runKind: .easy,
        plannedDistanceKm: 12,
        plannedElevationM: 150,
        runTargetType: .pace,
        runTargetLow: 360,
        runTargetHigh: 390,
        runZone: "Z2"
    )
    modelContext.insert(upcomingEasyRun)
    // Garmin auto-completed run: the app displays it as completed training
    // history without asking the athlete to save run details.
    modelContext.insert(RunLog(
        sessionId: upcomingEasyRun.id,
        completedAt: day(1, hour: 8),
        distanceKm: 5.5,
        movingSeconds: 33 * 60,
        elevationGainM: 60,
        averageHr: 138,
        averagePaceSecPerKm: 360,
        rpe: 0,
        feelScore: 3,
        garminActivityId: "preview-easy-run",
        source: .garmin,
        needsConfirmation: false,
        laps: [RunLap(kind: "run", meters: 1_000, seconds: 372, averageHr: 131), RunLap(kind: "run", meters: 1_000, seconds: 364, averageHr: 136)]
            + [360.0, 354, 350].map { RunLap(kind: "run", meters: 1_000, seconds: $0, averageHr: 140) }
            + [RunLap(kind: "run", meters: 500, seconds: 180, averageHr: 139)]
    ))

    let plan = CoachPlan(
        weekStart: rollingPlanStart(date: now, calendar: calendar),
        summary: "Two-week preview: streak recovered after one miss, with the next AI sessions still open.",
        source: .ai,
        generatedAt: day(-1, hour: 20)
    )
    modelContext.insert(plan)
    modelContext.insert(CoachVerdict(
        createdAt: day(-1, hour: 21),
        sourceLogId: latestLogID,
        headline: "Back on track",
        summary: "Seven sessions logged over two weeks. One missed day reset the streak, but the last four sessions rebuilt momentum.",
        latestChange: "Pull-ups moved from 5 to 8, push-ups from 20 to 28, and plank from 1:00 to 1:35.",
        recommendation: "Keep Friday as pull capacity and Saturday as core control. Do not add make-up volume for the missed session.",
        runningRead: "The easy run is complete and the next planned run can stay controlled.",
        strengthRead: "Strength is on track after four straight logged sessions.",
        nextStep: "Complete the next planned session as written and log the result.",
        watchItems: ["One missed day is already accounted for"],
        shouldUpdatePlan: false,
        contextState: "building",
        safetyFlags: ["shoulder warmed up before pull work"],
        evaluationStatus: "on_track",
        evaluationStatusLabel: "On track",
        adherencePct: 86,
        adherenceBand: "on_track",
        adherenceDueSessions: 7,
        adherenceFutureSessionsExcluded: 2,
        adherenceRationale: "86% meets the 80% adherence standard. 2 future sessions excluded.",
        readinessRationale: "No current readiness gate is blocking normal work.",
        progressRationale: "Recent pull-up, push-up, and plank numbers are improving.",
        planDecisionAction: "keep_plan",
        planDecisionRationale: "The current plan is still the right structure; execution is the lever.",
        coachSnapshot: """
        {"version":1,"generatedAt":"2026-06-28T12:00:00.000Z","status":"on_track","statusLabel":"On track","adherencePct":86,"readinessState":"building","planDecision":"keep_plan","shouldUpdatePlan":false,"nextAction":"Complete the next planned session as written and log the result.","facts":["Adherence 86%","Readiness building"]}
        """
    ))

    try modelContext.save()
}

@discardableResult
private func insertPreviewSession(
    date: Date,
    title: String,
    weekIndex: Int,
    focus: SessionFocus,
    status: SessionStatus,
    scoreImpact: Int,
    summary: String,
    pullTarget: Int,
    pushTarget: Int,
    plankTarget: Int,
    plannedRPE: Int? = nil,
    in modelContext: ModelContext
) -> WorkoutSession {
    let sessionEffort = previewPlannedEffort(
        plannedRPE: plannedRPE,
        status: status,
        focus: focus
    )
    let session = WorkoutSession(
        scheduledDate: date,
        title: title,
        weekIndex: weekIndex,
        focus: focus,
        status: status,
        scoreImpact: scoreImpact,
        summary: summary,
        plannedEffort: sessionEffort
    )
    modelContext.insert(session)

    let warmup = WorkoutBlock(sessionId: session.id, orderIndex: 0, name: "Warm-up", detail: "Joint prep and strict-form rehearsal.")
    let main = WorkoutBlock(sessionId: session.id, orderIndex: 1, name: focus.title, detail: "Keep reps clean and stop before form breaks.")
    modelContext.insert(warmup)
    modelContext.insert(main)

    modelContext.insert(SetPrescription(
        sessionId: session.id,
        blockId: warmup.id,
        orderIndex: 0,
        exercise: .shoulderMobility,
        sets: 2,
        targetReps: 8,
        restSeconds: 30,
        intensity: "Easy",
        plannedEffort: .light("Warm-up effort.")
    ))
    modelContext.insert(SetPrescription(
        sessionId: session.id,
        blockId: warmup.id,
        orderIndex: 1,
        exercise: .hollowHold,
        sets: 2,
        targetSeconds: 20,
        restSeconds: 30,
        intensity: "Controlled",
        plannedEffort: .light("Controlled prep work.")
    ))

    switch focus {
    case .pull:
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 100, exercise: .pullUp, sets: 5, targetReps: pullTarget, restSeconds: 120, intensity: "Hard", plannedEffort: sessionEffort))
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 101, exercise: .deadHang, sets: 3, targetSeconds: 25, restSeconds: 60, intensity: "Support", plannedEffort: .medium("Grip and shoulder support.")))
    case .push:
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 100, exercise: .pushUp, sets: 5, targetReps: pushTarget, restSeconds: 90, intensity: "Hard", plannedEffort: sessionEffort))
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 101, exercise: .pikePushUp, sets: 3, targetReps: max(3, pushTarget / 2), restSeconds: 75, intensity: "Support", plannedEffort: .medium("Shoulder support volume.")))
    case .core:
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 100, exercise: .plank, sets: 5, targetSeconds: plankTarget, restSeconds: 90, intensity: "Hard", plannedEffort: sessionEffort))
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 101, exercise: .hollowHold, sets: 4, targetSeconds: max(20, plankTarget / 2), restSeconds: 60, intensity: "Support", plannedEffort: .medium("Core support volume.")))
    case .mixed:
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 100, exercise: .pullUp, sets: 4, targetReps: pullTarget, restSeconds: 90, intensity: "Moderate", plannedEffort: .medium("Mixed-session pull volume.")))
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 101, exercise: .pushUp, sets: 4, targetReps: pushTarget, restSeconds: 75, intensity: "Moderate", plannedEffort: .medium("Mixed-session push volume.")))
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 102, exercise: .plank, sets: 3, targetSeconds: plankTarget, restSeconds: 60, intensity: "Moderate", plannedEffort: .medium("Mixed-session core volume.")))
    case .recovery:
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 100, exercise: .shoulderMobility, sets: 3, targetReps: 10, restSeconds: 30, intensity: "Easy", plannedEffort: .light("Recovery mobility.")))
        modelContext.insert(SetPrescription(sessionId: session.id, blockId: main.id, orderIndex: 101, exercise: .hollowHold, sets: 3, targetSeconds: 20, restSeconds: 45, intensity: "Easy", plannedEffort: .light("Easy recovery core.")))
    }

    return session
}

private func previewPlannedEffort(plannedRPE: Int?, status: SessionStatus, focus: SessionFocus) -> PlannedEffort {
    if let plannedRPE {
        return plannedEffort(targetRPE: plannedRPE, reason: "Preview planned RPE snapshot for \(focus.title.lowercased()) work.")
    }
    if status == .deload || focus == .recovery {
        return .light("Preview recovery or deload work.")
    }
    return .hard("Preview goal stimulus.")
}

private func plannedEffort(targetRPE: Int, reason: String) -> PlannedEffort {
    let normalizedRPE = min(10, max(1, targetRPE))
    let label = PlannedEffortLabel.fromRPE(normalizedRPE)
    let targetRIR: Int
    let stimulus: EffortStimulus

    switch label {
    case .light:
        targetRIR = 6
        stimulus = .technique
    case .medium:
        targetRIR = 4
        stimulus = .volume
    case .hard:
        targetRIR = 3
        stimulus = .strength
    case .veryHard:
        targetRIR = 1
        stimulus = .strength
    case .maxOutput:
        targetRIR = 0
        stimulus = .test
    }

    return PlannedEffort(
        label: label,
        targetRPE: normalizedRPE,
        targetRIR: targetRIR,
        stimulus: stimulus,
        reason: reason
    )
}
#endif
