import XCTest

/// Captures full-resolution screenshots of every screen and sheet for design
/// review. Not a functional test: it never asserts visual content, it only
/// fails when navigation breaks. Run with
/// `TEST_RUNNER_SCREENSHOT_DIR=<absolute dir> xcodebuild test ... -only-testing:FitnessAppUITests/DesignScreenshotTour`.
final class DesignScreenshotTour: XCTestCase {
    private var screenshotDirectory: URL? {
        ProcessInfo.processInfo.environment["SCREENSHOT_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    func testCaptureSeededScreens() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity"]
        app.launch()

        // Today, pristine.
        XCTAssertTrue(app.staticTexts["This week"].waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["save-run-feedback-button"].exists)
        snap(app, "01-today-top", in: directory)
        app.swipeUp()
        snap(app, "02-today-scrolled", in: directory)
        app.swipeDown()

        // Progress.
        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Readiness"].waitForExistence(timeout: 5))
        snap(app, "03-progress-top", in: directory)
        app.swipeUp()
        snap(app, "04-progress-scrolled", in: directory)

        // Coach.
        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        snap(app, "05-coach-top", in: directory)
        app.swipeUp()
        snap(app, "06-coach-scrolled", in: directory)
        if app.buttons["Advanced"].exists {
            app.buttons["Advanced"].tap()
            sleepBriefly()
            snap(app, "07-coach-advanced", in: directory)
        }

        // Calendar.
        app.openCalendar("Month")
        snap(app, "08-calendar-month", in: directory)
        app.openCalendar("List")
        snap(app, "09-calendar-list", in: directory)

        // Workout details sheet.
        let futureWorkout = app.buttons["week-plan-row-Pull Capacity"]
        if futureWorkout.waitForExistence(timeout: 5) {
            futureWorkout.tap()
            XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
            snap(app, "10-future-preview-sheet", in: directory)
            app.buttons["Done"].tap()
        }

        // Profile.
        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.staticTexts["Strength days"].waitForExistence(timeout: 5))
        snap(app, "11-profile-top", in: directory)
        app.swipeUp()
        snap(app, "12-profile-middle", in: directory)
        app.swipeUp()
        snap(app, "13-profile-bottom", in: directory)

        // Back to Today for the interactive flows.
        app.tabBars.buttons["Today"].tap()
        sleepBriefly()

        // Workout info popover/sheet from the due session's first prescription.
        app.swipeUp()
        let infoRow = app.buttons["Shoulder mobility details"].firstMatch
        if infoRow.waitForExistence(timeout: 5) {
            infoRow.tap()
            sleepBriefly()
            snap(app, "15-workout-info-sheet", in: directory)
            dismissSheet(app)
        }

        // Check every exercise box, then Finish & log -> LogWorkoutView sheet.
        var attempts = 0
        while app.buttons["exercise-checkbox-unchecked"].firstMatch.exists, attempts < 12 {
            app.buttons["exercise-checkbox-unchecked"].firstMatch.tap()
            attempts += 1
        }
        let finishButton = app.buttons["finish-and-log-button"]
        if finishButton.waitForExistence(timeout: 3) {
            finishButton.tap()
        }
        if app.buttons["Save log"].waitForExistence(timeout: 5) {
            snap(app, "16-log-workout-sheet", in: directory)
            app.buttons["Cancel"].tap()
        }
    }

    func testCaptureOnboarding() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting"]
        app.launch()

        XCTAssertTrue(app.buttons["Create profile"].waitForExistence(timeout: 8))
        snap(app, "00-onboarding-top", in: directory)
        app.swipeUp()
        snap(app, "00-onboarding-middle", in: directory)
        app.swipeUp()
        snap(app, "00-onboarding-bottom", in: directory)
    }

    func testCaptureNewPlan() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity"]
        app.launch()
        XCTAssertTrue(app.staticTexts["This week"].waitForExistence(timeout: 8))

        app.tabBars.buttons["Profile"].tap()
        let startButton = app.buttons["start-new-plan-button"]
        XCTAssertTrue(startButton.waitForExistence(timeout: 5))
        var attempts = 0
        while !startButton.isHittable, attempts < 8 {
            app.swipeUp()
            attempts += 1
        }
        app.swipeUp()
        snap(app, "new-plan-0-profile-entry", in: directory)
        startButton.tap()

        XCTAssertTrue(app.staticTexts["Start over"].waitForExistence(timeout: 5))
        snap(app, "new-plan-1-form-top", in: directory)
        for index in 2...6 {
            app.swipeUp()
            snap(app, "new-plan-\(index)-form", in: directory)
        }
        let start = app.buttons["new-plan-start-button"]
        attempts = 0
        while !start.isHittable, attempts < 4 {
            app.swipeUp()
            attempts += 1
        }
        start.tap()
        XCTAssertTrue(app.alerts["Start a new plan?"].waitForExistence(timeout: 5))
        snap(app, "new-plan-7-confirm", in: directory)
        app.alerts["Start a new plan?"].buttons["Start new plan"].tap()
        XCTAssertTrue(app.staticTexts["Waiting for the coach"].waitForExistence(timeout: 10))
        snap(app, "new-plan-8-offline", in: directory)
    }

    func testCaptureSpeedGoal() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal"]
        app.launch()
        XCTAssertTrue(app.staticTexts["This week"].waitForExistence(timeout: 8))
        snap(app, "speed-1-today", in: directory)
        app.swipeUp()
        snap(app, "speed-2-today-scrolled", in: directory)

        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["5 km time"].waitForExistence(timeout: 5))
        snap(app, "speed-3-progress-estimate", in: directory)

        app.openCalendar("List")
        let strides = app.buttons["week-plan-row-Easy run with strides"]
        app.reveal(strides, .up)
        strides.tap()
        XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Strides, 4 × 20 sec, Fast but relaxed. Easy jog 80 sec between."].exists)
        snap(app, "speed-3a-strides", in: directory)
        app.buttons["Done"].tap()
        let steady = app.buttons["week-plan-row-Long easy run"]
        app.reveal(steady, .up)
        steady.tap()
        XCTAssertTrue(app.images["Run in blocks"].waitForExistence(timeout: 5))
        snap(app, "speed-3a-steady", in: directory)
        app.buttons["Done"].tap()

        let sprints = app.buttons["6 × 100 m relaxed"]
        app.reveal(sprints, .down)
        snap(app, "speed-3b-history", in: directory)
        sprints.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Average of 6 repetitions")).firstMatch.waitForExistence(timeout: 5))
        snap(app, "speed-3c-run", in: directory)
        app.swipeUp()
        snap(app, "speed-3d-run-scrolled", in: directory)
        app.buttons["Cancel"].tap()
        // Steady runs: logged without laps, with its kilometres, and not rated yet.
        for (index, (title, direction)) in [("Easy Run", Swipe.down), ("Long Run", .up), ("Rate Easy Run", .up)].enumerated() {
            let run = app.buttons[title].firstMatch
            app.reveal(run, direction)
            run.tap()
            XCTAssertTrue(app.images["Run in blocks"].waitForExistence(timeout: 5))
            snap(app, "speed-3e-steady-\(index + 1)", in: directory)
            app.buttons["Cancel"].tap()
        }
        let rate = app.buttons["Rate 5K test"]
        app.reveal(rate, .down)
        rate.tap()
        let time = app.textFields["Time over 5 km"]
        XCTAssertTrue(time.waitForExistence(timeout: 5))
        time.tap()
        time.typeText("27:30")
        app.buttons["Done"].tap()
        snap(app, "speed-4-test-time", in: directory)
        let save = app.buttons["save-run-log-button"]
        var attempts = 0
        while !save.isHittable, attempts < 4 {
            app.swipeUp()
            attempts += 1
        }
        save.tap()

        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["27:30"].waitForExistence(timeout: 5))
        snap(app, "speed-5-progress-measured", in: directory)

        app.tabBars.buttons["Profile"].tap()
        attempts = 0
        while !app.staticTexts["Climb"].isHittable, attempts < 6 {
            app.swipeUp()
            attempts += 1
        }
        snap(app, "speed-6-profile", in: directory)

        // Today, right after the sprints.
        app.terminate()
        app.launchArguments.append("SeedSprintsToday")
        app.launch()
        XCTAssertTrue(app.staticTexts["This week"].waitForExistence(timeout: 8))
        snap(app, "speed-7-today-sprints", in: directory)
    }

    /// The calendar of an athlete with months of training behind them.
    func testCaptureCalendar() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedMonthsOfTraining"]
        app.launch()
        app.openCalendar("Month")
        snap(app, "calendar-1-month", in: directory)
        app.tapMonthDay("Easy run with strides, planned")
        snap(app, "calendar-2-chosen-day", in: directory)
        app.buttons["Next month"].tap()
        snap(app, "calendar-3-next-month", in: directory)
        app.buttons["calendar-today-button"].tap()
        sleepBriefly()
        app.buttons["Previous month"].tap()
        snap(app, "calendar-4-past-month", in: directory)
        app.tapMonthDay("Core control, done")
        snap(app, "calendar-5-past-day", in: directory)
        app.buttons["calendar-row-Core control"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
        snap(app, "calendar-6-logged-strength", in: directory)
        app.buttons["Done"].tap()

        app.openCalendar("List")
        snap(app, "calendar-7-list", in: directory)
        app.swipeUp()
        snap(app, "calendar-8-list-end", in: directory)
        app.buttons["Month"].tap()
        app.openCalendar("List")
        app.swipeDown()
        snap(app, "calendar-9-list-past", in: directory)
        let missed = app.buttons["calendar-row-Mixed Session"]
        app.reveal(missed, .down)
        missed.tap()
        XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
        snap(app, "calendar-10-missed", in: directory)
        app.buttons["Done"].tap()
        app.swipeDown(velocity: .fast)
        app.swipeDown(velocity: .fast)
        snap(app, "calendar-11-list-months-ago", in: directory)
        app.buttons["calendar-today-button"].tap()
        sleepBriefly()
        snap(app, "calendar-12-list-back-to-today", in: directory)
    }

    /// The half year, and its sketch in the month.
    func testCaptureHalfYear() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedMonthsOfTraining", "SeedHalfYear"]
        app.launch()
        app.openCalendar("Month")
        snap(app, "half-year-1-month", in: directory)
        app.buttons["Next month"].tap()
        sleepBriefly()
        snap(app, "half-year-2-next-month", in: directory)
        app.buttons["Next month"].tap()
        sleepBriefly()
        snap(app, "half-year-3-month-after", in: directory)
        // Back to the sketch: on the first days of a month all of it is in this one.
        for _ in 0..<2 where app.monthDay("Probably a long run") == nil {
            app.buttons["Previous month"].tap()
            sleepBriefly()
        }
        app.tapMonthDay("Probably a long run")
        app.swipeUp()
        snap(app, "half-year-4-chosen-week", in: directory)

        app.openCalendar("Half year")
        snap(app, "half-year-5-top", in: directory)
        let running = app.descendants(matching: .any)["season-chart-running"]
        app.reveal(running, .up)
        running.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.7)).tap()
        snap(app, "half-year-6-week-in-april", in: directory)
        running.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.7)).tap()
        snap(app, "half-year-7-week-in-may", in: directory)
        app.swipeUp(velocity: .slow)
        snap(app, "half-year-8-hard-runs", in: directory)
        app.swipeUp(velocity: .slow)
        snap(app, "half-year-9-strength", in: directory)
        let parts = app.buttons.matching(identifier: "season-part")
        app.reveal(parts.element(boundBy: 0), .up)
        app.swipeUp(velocity: .slow)
        snap(app, "half-year-10-first-part", in: directory)
        app.reveal(parts.element(boundBy: 1), .up)
        parts.element(boundBy: 1).tap()
        app.swipeUp(velocity: .slow)
        snap(app, "half-year-11-tempo-part", in: directory)
        parts.element(boundBy: 1).tap()
        app.reveal(parts.element(boundBy: 6), .up)
        snap(app, "half-year-12-closed-parts", in: directory)
        for page in 13...14 {
            app.swipeUp(velocity: .slow)
            snap(app, "half-year-\(page)-sources", in: directory)
        }
    }

    /// Needs a proxy (or a stub) answering POST /coach-chat; set
    /// TEST_RUNNER_COACH_PROXY_ENDPOINT to point at it.
    func testCaptureCoachChat() throws {
        guard let directory = screenshotDirectory else {
            throw XCTSkip("SCREENSHOT_DIR not set; the tour only runs for design capture.")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity"]
        app.launchEnvironment["COACH_PROXY_ENDPOINT"] = ProcessInfo.processInfo.environment["COACH_PROXY_ENDPOINT"]
            ?? "http://127.0.0.1:8787"
        app.launch()
        XCTAssertTrue(app.staticTexts["This week"].waitForExistence(timeout: 8))

        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        let chatTab = app.buttons["Chat"]
        XCTAssertTrue(chatTab.waitForExistence(timeout: 5))
        chatTab.tap()
        let input = app.textFields["coach-chat-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        snap(app, "chat-0-empty", in: directory)

        input.tap()
        input.typeText("What should I do today?")
        app.buttons["coach-chat-send-button"].tap()
        let status = app.staticTexts["coach-chat-status"]
        expectation(for: NSPredicate(format: "label == %@", "2 messages"), evaluatedWith: status)
        waitForExpectations(timeout: 60)
        snap(app, "chat-1-model-answer", in: directory)

        let followUps = app.descendants(matching: .any)["coach-chat-follow-ups"]
        XCTAssertTrue(followUps.waitForExistence(timeout: 5))
        followUps.buttons.firstMatch.tap()
        expectation(for: NSPredicate(format: "label == %@", "4 messages"), evaluatedWith: status)
        waitForExpectations(timeout: 60)
        snap(app, "chat-2-follow-up-answer", in: directory)

        let clearButton = app.buttons["coach-chat-clear-button"]
        XCTAssertTrue(clearButton.waitForExistence(timeout: 5))
        clearButton.tap()
        sleepBriefly()
        snap(app, "chat-3-clear-confirm", in: directory)
    }

    private func snap(_ app: XCUIApplication, _ name: String, in directory: URL) {
        sleepBriefly()
        let screenshot = XCUIScreen.main.screenshot()
        let url = directory.appendingPathComponent("\(name).png")
        try? screenshot.pngRepresentation.write(to: url)
    }

    private func dismissSheet(_ app: XCUIApplication) {
        let window = app.windows.firstMatch
        let start = window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12))
        let end = window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        start.press(forDuration: 0.05, thenDragTo: end)
        sleepBriefly()
    }

    private func sleepBriefly() {
        usleep(450_000)
    }
}

private enum Swipe {
    case up
    case down
}

private extension XCUIApplication {
    /// The calendar keeps the view it was last in, so a test always picks one.
    func openCalendar(_ style: String) {
        tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(buttons[style].waitForExistence(timeout: 5))
        buttons[style].tap()
    }

    /// The name of a month in its sky, with what the month adds up to: before its
    /// first workout is done, what is planned. The app is in English, whatever the
    /// language of the phone that runs the test.
    func monthHeader(monthsBack: Int = 0, adds: String = ".* km, [0-9]+ runs?.*") -> XCUIElement {
        let month = Calendar.current.date(byAdding: .month, value: -monthsBack, to: Date()) ?? Date()
        return element(month.formatted(Date.FormatStyle(locale: Locale(identifier: "en")).month(.wide)) + adds)
    }

    /// The first element with a label like this, whatever kind it is.
    func element(_ pattern: String) -> XCUIElement {
        descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", pattern)).firstMatch
    }

    /// The day of the month that says this. The months next to it are there as
    /// well, off screen, with some of the same days.
    func monthDay(_ text: String) -> XCUIElement? {
        buttons.matching(NSPredicate(format: "label CONTAINS %@", text)).allElementsBoundByIndex.first { frame.contains($0.frame) }
    }

    func tapMonthDay(_ text: String) {
        let day = monthDay(text)
        XCTAssertNotNil(day, "\(text) is not in this month")
        day?.tap()
    }

    /// Swipes until the element is there: the list only makes the days in sight,
    /// and the name of the week lies over the first one. Down goes back in time.
    /// One swipe can carry the element past, so once it is there its place decides.
    func reveal(_ element: XCUIElement, _ direction: Swipe) {
        func isInSight() -> Bool {
            element.exists && element.isHittable && (frame.height * 0.25...frame.height * 0.85).contains(element.frame.midY)
        }
        var direction = direction
        var attempts = 0
        while !isInSight(), attempts < 12 {
            if element.exists { direction = element.frame.midY < frame.midY ? .down : .up }
            if direction == .up { swipeUp(velocity: .slow) } else { swipeDown(velocity: .slow) }
            attempts += 1
        }
        XCTAssertTrue(isInSight(), "\(element) is not in the calendar")
    }
}

final class FitnessAppUITests: XCTestCase {
    func testOnboardingScreenShowsGoalSetup() {
        let app = launchFreshApp()

        XCTAssertTrue(app.staticTexts["Set up Groove"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Create profile"].exists)
    }

    func testOpeningScreenShowsAndLeaves() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "ShowOpening"]
        app.launch()

        XCTAssertTrue(app.buttons["Create profile"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.descendants(matching: .any)["opening-screen"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Set up Groove"].isHittable)
    }

    func testMainShellAndCoachGeneratorSurfaceAfterOnboarding() {
        let app = launchFreshApp()
        onboardDefault(app)

        XCTAssertTrue(app.staticTexts["No plan yet"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Plan your week"].exists)
        XCTAssertTrue(app.buttons["Open Coach"].exists)
        XCTAssertFalse(app.navigationBars["Today"].exists)

        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.navigationBars["Coach"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Ready for the first week"].exists)
        XCTAssertTrue(app.staticTexts["Plan"].exists)
        XCTAssertTrue(app.staticTexts["Automatic"].exists)
        XCTAssertTrue(app.buttons["Create week schedule"].exists)
        XCTAssertFalse(app.buttons["Read new session"].exists)
        // Coach inputs and technical fallback controls live behind Advanced;
        // the main surface keeps only the user-facing plan action visible.
        XCTAssertFalse(app.staticTexts["What I'll use"].exists)
    }

    func testCalendarShowsEmptyAIOnlyStateAfterOnboarding() {
        let app = launchFreshApp()
        onboardDefault(app)

        for style in ["Month", "List"] {
            app.openCalendar(style)
            XCTAssertTrue(app.monthHeader(adds: "").waitForExistence(timeout: 5), "The month is the title")
            let empty = app.staticTexts.matching(identifier: "Nothing planned yet. Your coach plans the week from Coach.")
            XCTAssertTrue(empty.firstMatch.waitForExistence(timeout: 5), style)
            XCTAssertEqual(empty.count, 1, "\(style) says it once")
            XCTAssertFalse(app.staticTexts["Rest day"].exists, "A day nobody planned is not a rest day")
        }
        XCTAssertFalse(app.navigationBars["Calendar"].exists)
    }

    func testCalendarMonthShowsTheChosenDay() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedMonthsOfTraining", "SeedHalfYear"]
        app.launch()
        app.openCalendar("Month")

        // It starts with the workouts of today. How heavy a day is, its steps in the month say.
        XCTAssertTrue(app.buttons["week-plan-row-5K-effort repeats"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.element("Today, .+ Intensity [1-5] of 5").exists)
        XCTAssertFalse(app.element("Intensity .+").exists, "Not explained again under the month")
        XCTAssertTrue(app.monthHeader().exists)
        XCTAssertTrue(app.element("[0-9]+ days to your first timed 5K").exists)
        XCTAssertFalse(app.buttons["calendar-today-button"].exists)

        // Every week ends with its running.
        let totals = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Week total, "))
        XCTAssertGreaterThan(totals.count, 3)

        // A day that is still to come, and its workout.
        app.tapMonthDay("Easy run with strides, planned")
        let strides = app.buttons["week-plan-row-Easy run with strides"]
        XCTAssertTrue(strides.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["week-plan-row-5K-effort repeats"].exists)
        app.reveal(strides, .up)
        strides.tap()
        XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
        app.buttons["Done"].tap()

        // Next month only the half year knows, week by week.
        app.tabBars.buttons["Calendar"].tap()
        if !app.buttons["Next month"].isHittable { app.swipeDown() }
        app.buttons["Next month"].tap()
        // On the first days of a month the next one can start behind the sketch.
        XCTAssertTrue(app.element("(Next week.*|Week of .+)").waitForExistence(timeout: 5))
        XCTAssertTrue(app.element("(The days can still change. )?You'll see each workout 6 days before it starts.").exists)
        app.buttons["calendar-today-button"].tap()
        XCTAssertTrue(app.buttons["week-plan-row-5K-effort repeats"].waitForExistence(timeout: 5))

        // Two months back: what the month adds up to, and the way back.
        app.buttons["Previous month"].tap()
        XCTAssertTrue(app.buttons["calendar-today-button"].waitForExistence(timeout: 5))
        app.buttons["Previous month"].tap()
        XCTAssertTrue(app.monthHeader(monthsBack: 2).waitForExistence(timeout: 5))
        app.buttons["calendar-today-button"].tap()
        XCTAssertTrue(app.buttons["week-plan-row-5K-effort repeats"].waitForExistence(timeout: 5))

        // The tab itself is a way back too, and it always opens at today.
        app.buttons["Previous month"].tap()
        XCTAssertTrue(app.monthHeader(monthsBack: 1).waitForExistence(timeout: 5))
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(app.buttons["week-plan-row-5K-effort repeats"].waitForExistence(timeout: 5))
        app.buttons["Previous month"].tap()
        XCTAssertTrue(app.monthHeader(monthsBack: 1).waitForExistence(timeout: 5))
        app.tabBars.buttons["Progress"].tap()
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(app.buttons["week-plan-row-5K-effort repeats"].waitForExistence(timeout: 5))
    }

    func testCalendarListOpensAtTodayAndFindsItsWayBack() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedMonthsOfTraining"]
        app.launch()
        app.openCalendar("List")

        // Months of training lie above today, and still it opens there.
        let run = app.buttons["week-plan-row-5K-effort repeats"]
        XCTAssertTrue(run.waitForExistence(timeout: 5))
        XCTAssertTrue(run.isHittable)
        let top = run.frame.minY
        XCTAssertLessThan(top, app.frame.height * 0.4, "Today stands near the top")
        XCTAssertTrue(app.monthHeader().exists)
        XCTAssertFalse(app.buttons["calendar-today-button"].exists)

        // The button, a second tap on the tab, and another tab in between.
        let todayButton = app.buttons["calendar-today-button"]
        let waysBack: [(String, () -> Void)] = [
            ("button", { todayButton.tap() }),
            ("tab", { app.tabBars.buttons["Calendar"].tap() }),
            ("reopen", { app.tabBars.buttons["Progress"].tap(); app.tabBars.buttons["Calendar"].tap() })
        ]
        for (name, goBack) in waysBack {
            // Until the sky is that of another month, and today far enough away for
            // its button: on the first of a month one swipe does only the former.
            var swipes = 0
            while app.monthHeader().exists || !todayButton.exists, swipes < 6 {
                app.swipeDown(velocity: .fast)
                swipes += 1
            }
            XCTAssertFalse(app.monthHeader().exists, name)
            XCTAssertTrue(todayButton.waitForExistence(timeout: 5), name)
            XCTAssertFalse(run.exists && run.isHittable, name)
            goBack()
            XCTAssertTrue(run.waitForExistence(timeout: 5), name)
            expectation(for: NSPredicate { _, _ in abs(run.frame.minY - top) < 24 }, evaluatedWith: run)
            waitForExpectations(timeout: 5)
            XCTAssertTrue(app.monthHeader().waitForExistence(timeout: 5), name)
            XCTAssertFalse(todayButton.exists, name)
        }
    }

    func testCalendarHalfYearShowsWhatToExpect() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedHalfYear"]
        app.launch()
        app.openCalendar("Half year")

        // What it may bring, and every week from this one on.
        XCTAssertTrue(app.element("What to expect by .+").waitForExistence(timeout: 5))
        XCTAssertTrue(app.element("5K, Test on .+, now about 28:45, goal 17:30").exists)
        XCTAssertTrue(app.element("Push-ups in one set, 40–55, now .+, goal .+").exists)
        let running = app.descendants(matching: .any)["season-chart-running"]
        let pullUps = app.descendants(matching: .any)["season-chart-pullUps"]
        func week(_ chart: XCUIElement) -> String { chart.value as? String ?? "" }
        XCTAssertNotNil(week(running).range(of: "^This week, building week 1 of 2, [0-9]+ runs, (longest|timed 5K on) ", options: .regularExpression), week(running))

        // A tap chooses a week in all charts, and so does a finger that slides over them. The charts stay where they are.
        let place = running.frame.minY
        running.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.7)).tap()
        let tapped = week(running)
        XCTAssertFalse(tapped.hasPrefix("This week"), tapped)
        XCTAssertFalse(week(pullUps).hasPrefix("This week"), week(pullUps))
        running.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.7))
            .press(forDuration: 0.05, thenDragTo: running.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.7)))
        XCTAssertNotEqual(week(running), tapped)
        XCTAssertEqual(running.frame.minY, place, accuracy: 0.5)

        // "Now" under the bars leads back to this week.
        app.buttons.matching(identifier: "season-now").firstMatch.tap()
        XCTAssertTrue(week(running).hasPrefix("This week"), week(running))
        running.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.7)).tap()
        let slid = week(running)
        XCTAssertFalse(slid.hasPrefix("This week"), slid)

        // Up and down is scrolling, also when it starts on a chart.
        let top = running.frame.minY
        running.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.9))
            .press(forDuration: 0.05, thenDragTo: running.coordinate(withNormalizedOffset: CGVector(dx: 0.42, dy: -1)))
        XCTAssertLessThan(running.frame.minY, top - 80, "It scrolls")
        XCTAssertEqual(week(running), slid)

        // The parts: the one that is under way is open, another one opens with a tap.
        let parts = app.buttons.matching(identifier: "season-part")
        app.reveal(parts.element(boundBy: 0), .up)
        XCTAssertEqual(parts.element(boundBy: 0).value as? String, "open")
        app.reveal(parts.element(boundBy: 1), .up)
        XCTAssertEqual(parts.element(boundBy: 1).value as? String, "closed")
        let closed = parts.element(boundBy: 1).label.replacingOccurrences(of: "\u{00A0}", with: " ")
        XCTAssertTrue(closed.contains("km a week, 3 to 5 × 1 km tempo"), closed)
        parts.element(boundBy: 1).tap()
        XCTAssertTrue(app.element(".*Push-ups get more sets on two days.").waitForExistence(timeout: 5))
        XCTAssertEqual(parts.element(boundBy: 1).value as? String, "open")

        // The tab itself goes back to this week.
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(week(running).hasPrefix("This week"), week(running))
    }

    func testFinishedStrengthSessionShowsWhatWasLogged() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity"]
        app.launch()
        app.openCalendar("List")

        let session = app.buttons["Push + Core"]
        app.reveal(session, .down)
        XCTAssertTrue((session.value as? String)?.contains("28 push-ups") == true)
        XCTAssertTrue((session.value as? String)?.contains("RPE 8, 2 harder than planned") == true)
        session.tap()
        XCTAssertTrue(app.staticTexts["Push-ups, best set, 28"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Effort, RPE 8, planned 6"].exists)
        XCTAssertTrue(app.staticTexts["Good session, little tired after work."].exists)
    }

    func testProgressScreenAfterOnboarding() {
        let app = launchFreshApp()
        onboardDefault(app)

        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Progress"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.navigationBars["Progress"].exists)
        XCTAssertTrue(app.staticTexts["Sessions in a row"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Best streak"].exists)
        XCTAssertTrue(app.staticTexts["Missed"].exists)
        XCTAssertTrue(app.staticTexts["Pull-ups"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["PENALTIES"].exists)
        XCTAssertFalse(app.buttons["History"].exists)
        XCTAssertFalse(app.buttons["Consistency details and benchmarks"].exists)
    }

    /// Tests of months ago, with ordinary sets and runs after them.
    func testProgressKeepsTheTestResults() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedMonthsOfTraining"]
        app.launch()
        app.tabBars.buttons["Progress"].tap()
        func caption(_ start: String) -> XCUIElement { app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch }
        XCTAssertTrue(caption("Timed 5K: 29:50 on ").waitForExistence(timeout: 5))
        let pushUps = caption("Tests: 30 on ")
        XCTAssertTrue(pushUps.waitForExistence(timeout: 5))
        XCTAssertTrue(pushUps.label.contains(", 42 on "), pushUps.label)
        XCTAssertTrue(app.staticTexts["42"].exists, "Not the 28 of the last session")
        if let directory = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] {
            for (index, name) in ["top", "strength"].enumerated() {
                if index > 0 { app.swipeUp() }
                Thread.sleep(forTimeInterval: 1)
                try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("progress-\(name).png"))
            }
        }
    }

    func testCoachReadAndAdvancedControlsAfterOnboarding() {
        let app = launchFreshApp()
        onboardDefault(app)

        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.navigationBars["Coach"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Ready for the first week"].exists)
        XCTAssertFalse(app.staticTexts["WEEK PLAN"].exists)
        XCTAssertFalse(app.buttons["Context"].exists)
        XCTAssertFalse(app.buttons["Rules"].exists)
        tapWhenReady(app.buttons["Advanced"], in: app)
        XCTAssertTrue(app.staticTexts["What I'll use"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Model"].waitForExistence(timeout: 5))
        // The proxy endpoint is configuration, not app state: no proxy status,
        // endpoint display, or endpoint editing may exist anywhere in the app.
        XCTAssertFalse(app.staticTexts["Proxy status"].exists)
        XCTAssertFalse(app.buttons["Check proxy"].exists)
        XCTAssertFalse(app.textFields["Proxy endpoint"].exists)
        XCTAssertFalse(app.textFields["Custom model ID"].exists)
        XCTAssertFalse(app.staticTexts["Technical checks"].exists)
    }

    func testProfileResetFlowUsesAIOnlyPlanCreation() {
        let app = launchFreshApp()
        onboardDefault(app)

        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.staticTexts["Goals"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.navigationBars["Profile"].exists)
        XCTAssertFalse(app.staticTexts["Local fallback plan"].exists)
        XCTAssertFalse(app.buttons["Regenerate local fallback week"].exists)
        XCTAssertTrue(app.staticTexts["Strength days"].waitForExistence(timeout: 5))
        tapWhenReady(app.buttons["Sa"], in: app)
        tapWhenReady(app.buttons["Tu"], in: app)

        app.tabBars.buttons["Coach"].tap()
        // The coach inputs live behind Advanced now; expand it to read the
        // week shape the coach will use.
        tapWhenReady(app.buttons["Advanced"], in: app)
        let updatedWeekShape = app.descendants(matching: .any)["coach-week-shape"]
        XCTAssertTrue(updatedWeekShape.waitForExistence(timeout: 5))
        XCTAssertTrue(updatedWeekShape.label.contains("Mo, Tu, We, Fr"))

        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.staticTexts["Reminder"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.switches["Training reminder"].exists)
        XCTAssertTrue(app.datePickers["reminder-time-picker"].exists)
        XCTAssertFalse(app.buttons["Request and schedule"].exists)
        tapWhenReady(app.buttons["Wipe all app data"], in: app)
        XCTAssertTrue(app.alerts["Wipe all app data?"].waitForExistence(timeout: 5))
        app.alerts["Wipe all app data?"].buttons["Wipe everything"].tap()
        XCTAssertTrue(app.staticTexts["Set up Groove"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Create profile"].exists)
    }

    /// Profile > Start a new plan > confirm, on the seeded demo history, with
    /// no coach to reach (leaving Profile asks again, and a local proxy would
    /// answer): the history must survive and the open plan must be gone.
    func testStartNewPlanKeepsHistoryAndClearsTheOpenPlan() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity"]
        app.launchEnvironment["COACH_PROXY_ENDPOINT"] = "http://127.0.0.1:9"
        app.launch()
        XCTAssertTrue(app.staticTexts["Today Simulation"].waitForExistence(timeout: 8))

        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.staticTexts["Goals"].waitForExistence(timeout: 5))
        XCTAssertTrue(staticText(app, "Want a fresh start? Redo your race, goals, numbers and training days, and the coach plans a new week. Your logs, runs, streaks and coach chat stay.").waitForExistence(timeout: 5))
        tapWhenReady(app.buttons["Start a new plan"], in: app)

        // Pre-filled from the profile, the race goal and the best logged sets.
        XCTAssertTrue(app.staticTexts["Start over"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["New plan"].firstMatch.exists)
        // Profile's own race editor sits behind the sheet; this is the form's field.
        XCTAssertEqual(app.textFields["race-name-field"].value as? String, "Eiger Ultra 51K")
        XCTAssertTrue(app.buttons["Keep current"].isSelected)
        XCTAssertEqual(app.staticTexts["Pull-ups now"].value as? String, "8")
        XCTAssertEqual(app.staticTexts["Push-ups now"].value as? String, "28")
        XCTAssertEqual(app.staticTexts["Plank now"].value as? String, "1:35")
        XCTAssertTrue(app.staticTexts["Now is your current level: your baseline, raised by any better set you logged. Pick Retest to type new numbers."].exists)

        tapWhenReady(app.buttons["45 min"], in: app)
        XCTAssertTrue(app.buttons["45 min"].isSelected)
        tapWhenReady(app.buttons["new-plan-start-button"], in: app)
        let confirm = app.alerts["Start a new plan?"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        XCTAssertTrue(staticText(confirm, "Open sessions from today on are removed, also from your watch. Your logs, runs, readiness, streaks and coach chat stay.").exists)
        confirm.buttons["Start new plan"].tap()

        XCTAssertTrue(app.staticTexts["Waiting for the coach"].waitForExistence(timeout: 10))
        XCTAssertTrue(staticText(app, "Your new goals are saved and the old open sessions are gone. Groove can't reach the coach right now, so it asks again the next time you open the app. You can also plan the week from Coach.").exists)
        XCTAssertTrue(app.buttons["Try again"].exists)
        app.buttons["Done"].tap()
        XCTAssertTrue(app.buttons["start-new-plan-button"].waitForExistence(timeout: 5))

        // Calendar: history kept, the open sessions from today on are gone.
        app.openCalendar("List")
        XCTAssertTrue(app.staticTexts["Nothing planned yet. Your coach plans the week from Coach."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["week-plan-row-Today Simulation"].exists)
        XCTAssertFalse(app.buttons["week-plan-row-Pull Capacity"].exists)
        app.reveal(app.buttons["Push + Core"], .down)

        // Coach: the old read is cleared and waits for the next one.
        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coach read needed"].exists)
        XCTAssertFalse(app.staticTexts["Back on track"].exists)

        // Progress: logged numbers and the race stay.
        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Progress"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Weekly distance"].exists)
        XCTAssertTrue(app.staticTexts["Missed"].exists)
    }

    func testFinishedRunShowsItsGarminRatingAndRepetitions() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal"]
        app.launch()
        app.openCalendar("List")

        let sprints = app.buttons["6 × 100 m relaxed"]
        app.reveal(sprints, .down)
        XCTAssertTrue((sprints.value as? String)?.contains("RPE 8") == true, "The calendar shows the rating")
        XCTAssertTrue((sprints.value as? String)?.contains("reps 3:51 /km") == true, "The calendar shows the pace that counted")
        sprints.tap()

        XCTAssertTrue(app.staticTexts["3:51 /km, Average of 6 repetitions. Planned: 4:00\u{2013}4:20 /km. All 6 faster than planned"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.images["Run in blocks"].value as? String, "Warm-up, 6 × 100 m, Cool-down")
        XCTAssertTrue(repetitionRow(app, "Repetition 1, 100 m, 22.6 sec, 3:46 /km").exists)
        XCTAssertTrue(repetitionRow(app, "Repetition 6, 103 m, 23.9 sec, 3:52 /km").exists)
        XCTAssertTrue(app.staticTexts["8, Very hard"].exists)
        XCTAssertTrue(app.buttons["Weak"].isSelected)
        XCTAssertFalse(elementContaining(app, "reps left").exists, "Reps left is for strength work")
        app.buttons["Cancel"].tap()

        // Nobody rated the test yet: the screen must not suggest a rating.
        let unrated = app.buttons["Rate 5K test"]
        app.reveal(unrated, .up)
        unrated.tap()
        XCTAssertTrue(app.staticTexts["Not rated yet"].waitForExistence(timeout: 5))
        for value in 1...10 {
            XCTAssertFalse(app.buttons["RPE \(value)"].isSelected, "RPE \(value)")
        }
        XCTAssertFalse(app.buttons["Normal"].isSelected)
        XCTAssertFalse(elementContaining(app, "Average of").exists, "A run without laps has no repetitions to show")
        XCTAssertEqual(app.images["Run in blocks"].value as? String, "Average only")
    }

    func testEveryRunIsDrawnInBlocks() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal"]
        app.launch()
        let blocks = app.images["Run in blocks"]

        // The run of today.
        XCTAssertTrue(blocks.waitForExistence(timeout: 8))
        XCTAssertEqual(blocks.value as? String, "Warm-up, 6 × 400 m, Cool-down")

        // Runs that are still to come, a steady one too.
        app.openCalendar("List")
        for (title, value) in [("Easy run with strides", "Easy 2 km, 4 × 20 sec, Easy 700 m"), ("Long easy run", "12 km")] {
            let run = app.buttons["week-plan-row-\(title)"]
            app.reveal(run, .up)
            run.tap()
            XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
            XCTAssertEqual(blocks.value as? String, value)
            app.buttons["Done"].tap()
        }

        // A steady run: every kilometre, and its average as the headline.
        let long = app.buttons["Long Run"]
        app.reveal(long, .down)
        long.tap()
        XCTAssertTrue(blocks.waitForExistence(timeout: 5))
        XCTAssertTrue((blocks.value as? String)?.hasPrefix("6:48, 6:42, 6:39, ") == true)
        XCTAssertTrue(elementContaining(app, "in 1:48:00, 149 bpm. Planned: 130\u{2013}150 bpm").exists)
        XCTAssertFalse(repetitionRow(app, "Repetition 1, .*").exists)
    }

    func testTodayShowsTheRepetitionsOfTheRunThatWasJustFinished() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "SeedSpeedGoal", "SeedSprintsToday"]
        app.launch()

        let card = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Average of 6 repetitions")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 8))
        XCTAssertTrue(card.label.contains("All 6 faster than planned"))
        XCTAssertFalse(repetitionRow(app, "Repetition 1, 100 m, 22.6 sec, 3:46 /km").exists, "The rows are on the run's own screen")

        scrollToHittable(card, in: app)
        card.tap()
        XCTAssertTrue(repetitionRow(app, "Repetition 1, 100 m, 22.6 sec, 3:46 /km").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["8, Very hard"].exists)
    }

    /// A match by pattern: the tenths have a comma or a point, by region.
    private func repetitionRow(_ app: XCUIApplication, _ pattern: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", pattern)).firstMatch
    }

    func testTwoWeekSeedPreviewDataSurfaces() {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity"]
        app.launch()

        XCTAssertTrue(app.staticTexts["Route"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["This week"].exists)
        XCTAssertFalse(app.staticTexts["CONSISTENCY"].exists)
        XCTAssertFalse(app.staticTexts["Rest day"].exists)
        XCTAssertFalse(app.buttons["save-run-feedback-button"].exists)
        XCTAssertTrue(app.staticTexts["Today Simulation"].exists)
        XCTAssertTrue(app.staticTexts["Pull-up"].exists)
        XCTAssertTrue(app.buttons["exercise-checkbox-unchecked"].exists)

        app.openCalendar("List")
        XCTAssertTrue(app.buttons["week-plan-row-Today Simulation"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Rest day"].firstMatch.exists)

        let futureWorkout = app.buttons["week-plan-row-Pull Capacity"]
        app.reveal(futureWorkout, .up)
        futureWorkout.tap()
        XCTAssertTrue(app.staticTexts["Workout details"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Warm-up"].exists)
        XCTAssertTrue(app.staticTexts["Pull-up"].exists)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'Opens on '")).firstMatch.exists)
        XCTAssertFalse(app.buttons["exercise-checkbox-unchecked"].exists)
        app.buttons["Done"].tap()

        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Progress"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Readiness"].exists)
        XCTAssertTrue(app.staticTexts["Weekly distance"].exists)
        // Longest run (6 weeks) from the confirmed seed long run; weekly sums are
        // weekday-dependent, so the stable longest-run value is asserted instead.
        // The decimal separator follows the simulator locale, so match both forms.
        let longestRun = app.staticTexts.matching(
            NSPredicate(format: "label MATCHES %@", "16[.,]4 km")
        ).firstMatch
        XCTAssertTrue(longestRun.exists)
        XCTAssertTrue(app.staticTexts["Missed"].exists)
        XCTAssertTrue(app.staticTexts["1"].exists)
        XCTAssertFalse(app.staticTexts["PENALTIES"].exists)
        XCTAssertFalse(app.buttons["Consistency details and benchmarks"].exists)

        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Back on track"].exists)
        XCTAssertTrue(app.staticTexts["Running"].exists)
        XCTAssertTrue(app.staticTexts["Strength"].exists)
        XCTAssertTrue(app.staticTexts["Next step"].exists)
        XCTAssertTrue(app.staticTexts["coach-read-updated-at"].exists)
        XCTAssertFalse(app.buttons["Read new session"].exists)
    }

    func testCoachChatAnswersSixConnectedQuestionsWithSeededTrainingData() throws {
        #if targetEnvironment(simulator)
        guard localCoachProxyIsReachable() else {
            throw XCTSkip("Start the local proxy at \(coachProxyHealthURL()?.absoluteString ?? "http://127.0.0.1:8787/health") to verify coach chat end to end.")
        }
        #endif

        let app = XCUIApplication()
        app.launchArguments = ["UITesting", "SeedTwoWeeksActivity", "RunCoachChatScript"]
        app.launchEnvironment["COACH_PROXY_ENDPOINT"] = coachProxyEndpoint()
        app.launch()

        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        tapWhenReady(app.buttons["Chat"], in: app)
        XCTAssertTrue(app.textFields["coach-chat-input"].waitForExistence(timeout: 5))

        let status = app.staticTexts["coach-chat-status"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        let sixTurnsComplete = NSPredicate(format: "label == %@", "12 messages")
        expectation(for: sixTurnsComplete, evaluatedWith: status)
        // Six coach-model turns take a few seconds each; quick answers are instant.
        waitForExpectations(timeout: 240)

        XCTAssertFalse(elementContaining(app, "Not sent").exists)
        XCTAssertTrue(
            revealInChat(app, app.descendants(matching: .any)["coach-chat-follow-ups"], olderFirst: false),
            "Expected follow-up questions under the last coach answer"
        )

        // A proxy without an OpenAI key answers with the built-in quick
        // answers, whose copy is fixed. Model answers vary, so only their
        // shape is checked above.
        if elementContaining(app, "Quick answer (coach model unavailable)").waitForExistence(timeout: 2) {
            assertChatContains(app, "Keep going")
            assertChatContains(app, "one more honest")
            assertChatContains(app, "recent pain up to 4/10")
            assertChatContains(app, "Earlier you asked about your biggest improvement point, motivation, and fatigue")
            assertChatContains(app, "against the 80% standard")
            assertChatContains(app, "Keep shoulders warm before pull work")
        }

        let clearButton = app.buttons["coach-chat-clear-button"]
        XCTAssertTrue(clearButton.waitForExistence(timeout: 5))
        clearButton.tap()
        // The header button shares the label; the dialog's button is the other one.
        let confirmClear = app.buttons
            .matching(NSPredicate(format: "label == %@ AND identifier != %@", "Clear conversation", "coach-chat-clear-button"))
            .firstMatch
        XCTAssertTrue(confirmClear.waitForExistence(timeout: 5))
        confirmClear.tap()
        XCTAssertTrue(app.descendants(matching: .any)["coach-chat-starter"].waitForExistence(timeout: 5))
        XCTAssertFalse(status.label.hasSuffix("messages"))
        XCTAssertFalse(clearButton.exists)
    }

    func testProfileDebugSeedButtonLoadsDemoHistory() {
        let app = launchFreshApp()
        onboardDefault(app)

        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.staticTexts["Goals"].waitForExistence(timeout: 5))
        tapWhenReady(app.buttons["seed-demo-history-button"], in: app)
        XCTAssertTrue(app.alerts["Replace with demo history?"].waitForExistence(timeout: 5))
        app.alerts["Replace with demo history?"].buttons["Seed demo history"].tap()

        app.tabBars.buttons["Coach"].tap()
        XCTAssertTrue(app.staticTexts["Coach read"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Back on track"].exists)
        XCTAssertTrue(app.staticTexts["coach-read-updated-at"].exists)
        XCTAssertFalse(app.buttons["Read new session"].exists)

        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Readiness"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Weekly distance"].exists)
    }

    private func launchFreshApp() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["UITesting"]
        app.launch()
        return app
    }

    private func scrollToHittable(_ element: XCUIElement, in app: XCUIApplication) {
        var attempts = 0
        while !element.isHittable, attempts < 6 {
            app.swipeUp()
            attempts += 1
        }
    }

    private func onboardDefault(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["Create profile"].waitForExistence(timeout: 5))
        tapWhenReady(app.buttons["Create profile"], in: app)
    }

    private func tapWhenReady(_ element: XCUIElement, in app: XCUIApplication) {
        var attempts = 0
        while !element.waitForExistence(timeout: 1) && attempts < 4 {
            app.swipeUp()
            attempts += 1
        }
        XCTAssertTrue(element.exists)

        attempts = 0
        while !element.isHittable && attempts < 4 {
            app.swipeUp()
            attempts += 1
        }
        XCTAssertTrue(element.isHittable)
        element.tap()
    }

    /// Exact-label lookup for copy longer than the 128-character limit of
    /// subscript queries.
    private func staticText(_ root: XCUIElement, _ label: String) -> XCUIElement {
        root.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func askCoach(_ app: XCUIApplication, _ question: String, expect expectedText: String) {
        let input = app.textFields["coach-chat-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText(question)
        let sendButton = app.buttons["coach-chat-send-button"]
        XCTAssertTrue(sendButton.waitForExistence(timeout: 5))
        usleep(150_000)
        sendButton.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(textContaining(app, expectedText).waitForExistence(timeout: 15))
        waitForCoachTypingToFinish(app)
    }

    private func textContaining(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch
    }

    private func elementContaining(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] %@", text))
            .firstMatch
    }

    private func assertChatContains(
        _ app: XCUIApplication,
        _ text: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if !revealInChat(app, elementContaining(app, text), olderFirst: true) {
            XCTFail("Expected coach chat to contain: \(text)", file: file, line: line)
        }
    }

    /// The chat only renders bubbles near the screen, so an element may need
    /// scrolling into view: through older messages first, or newer first.
    private func revealInChat(_ app: XCUIApplication, _ element: XCUIElement, olderFirst: Bool) -> Bool {
        if element.waitForExistence(timeout: 2) {
            return true
        }
        let scrollView = app.scrollViews["coach-chat-scroll"]
        let surface: XCUIElement = scrollView.exists ? scrollView : app
        let towardOlder = { surface.swipeDown() }
        let towardNewer = { surface.swipeUp() }
        for swipe in olderFirst ? [towardOlder, towardNewer] : [towardNewer, towardOlder] {
            for _ in 0..<10 {
                swipe()
                if element.waitForExistence(timeout: 1) {
                    return true
                }
            }
        }
        return false
    }

    private func waitForCoachTypingToFinish(_ app: XCUIApplication) {
        let typing = app.descendants(matching: .any)["coach-chat-typing"]
        if typing.exists {
            let gone = NSPredicate(format: "exists == false")
            expectation(for: gone, evaluatedWith: typing)
            waitForExpectations(timeout: 5)
        }
        usleep(150_000)
    }

    private func localCoachProxyIsReachable() -> Bool {
        guard let url = coachProxyHealthURL() else { return false }
        let expectation = XCTestExpectation(description: "local coach proxy health")
        var reachable = false
        URLSession.shared.dataTask(with: url) { _, response, _ in
            if let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) {
                reachable = true
            }
            expectation.fulfill()
        }.resume()
        _ = XCTWaiter.wait(for: [expectation], timeout: 2)
        return reachable
    }

    private func coachProxyHealthURL() -> URL? {
        var rawValue = coachProxyEndpoint()
        if !rawValue.contains("://") {
            rawValue = "http://\(rawValue)"
        }
        guard var components = URLComponents(string: rawValue) else { return nil }
        components.path = "/health"
        components.query = nil
        return components.url
    }

    private func coachProxyEndpoint() -> String {
        if let endpoint = usableProxyEndpoint(ProcessInfo.processInfo.environment["COACH_PROXY_ENDPOINT"]) {
            return endpoint
        }
        if let endpoint = usableProxyEndpoint(Bundle(for: type(of: self)).object(forInfoDictionaryKey: "CoachProxyEndpoint") as? String) {
            return endpoint
        }
        return "http://127.0.0.1:8787"
    }

    private func usableProxyEndpoint(_ value: String?) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !trimmed.contains("$(") else { return nil }
        return trimmed
    }
}
