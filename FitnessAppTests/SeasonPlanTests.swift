import SwiftData
import XCTest
@testable import FitnessApp

/// The half year the coach sends: read, kept with the plan it belongs to, and
/// laid over the calendar. Today is Wednesday 30 December 2026.
@MainActor
final class SeasonPlanTests: XCTestCase {
    private var calendar: Calendar!
    private var today: Date!

    override func setUp() {
        super.setUp()
        calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Amsterdam")!
        calendar.firstWeekday = 2
        today = date(2026, 12, 30)
    }

    // MARK: From the coach

    func testTheAppReadsTheHalfYearOfTheProxy() throws {
        let plan = try JSONDecoder.coachDecoder.decode(AutoPlanGeneratedPlan.self, from: Data(Self.generatedPlan(season: Self.season).utf8))
        let outline = try XCTUnwrap(plan.seasonOutline)
        XCTAssertEqual(outline.basis, .init(planStartedOn: "2026-12-24", race: .init(day: "2028-12-24", distanceKm: 5)))
        XCTAssertEqual(outline.weeks.map(\.monday), ["2026-12-28", "2027-01-11", "2027-02-15"])
        XCTAssertEqual(outline.weeks[0].km, SeasonOutline.Amount(low: 16, high: 18))
        XCTAssertEqual(outline.weeks[0].longestRunKm, 7.5)
        XCTAssertNil(outline.weeks[1].longestRunKm, "The timed 5K takes its place")
        XCTAssertEqual(outline.weeks[1].events.map(\.date), ["2027-01-16"])
        XCTAssertEqual(outline.weeks[2].events.first?.metrics, ["pullUps", "pushUps"])
        XCTAssertEqual(outline.blocks[0].choice?.strengthFocus.pullUps, "strength")
        XCTAssertNil(outline.blocks[1].choice, "The weeks around a race")
        XCTAssertEqual(outline.expectations.pushUps, SeasonOutline.Expectation(low: 40, high: 55, note: "From your last tests."))
        XCTAssertNil(outline.expectations.raceSeconds.low)
        XCTAssertEqual(plan.sketch?.map(\.run), [nil, "quality", "timed_5k"])
        XCTAssertEqual(plan.sketch?.first?.strength, true)
        XCTAssertNil(outline.weeks[0].hardRuns, "A half year of before the coach planned the hard runs")
        XCTAssertNil(outline.usualWeekKm)
        XCTAssertNil(outline.evidence)
    }

    func testTheAppReadsTheHardRunsAndWhatTheHalfYearIsBasedOn() throws {
        let season = Self.season
            .replacingOccurrences(of: #""longestRunKm": 7.5,"#, with: #""longestRunKm": 7.5, "runs": 4, "hardRuns": [{"effort": "steady", "repeats": 1, "meters": 0, "seconds": 1500}], "hardKm": 4.3,"#)
            .replacingOccurrences(of: #""longestRunKm": null, "pullUps": {"#, with: #""longestRunKm": null, "runs": 4, "hardRuns": [], "hardKm": 0, "pullUps": {"#)
            .replacingOccurrences(of: #""version": 1,"#, with: #"""
            "version": 2, "researchedOn": "2027-01-02", "usualWeekKm": {"low": 45, "high": 70}, "heldBackBy": "Your calf is still sore.",
            "evidence": [{"text": "Runners at your goal run more.", "sources": [{"title": "A plan", "url": "https://www.example.org/plan"}]}],
            """#)
            .replacingOccurrences(of: #""run": "quality"}"#, with: #""run": "quality", "hardRun": {"effort": "hills", "repeats": 8, "meters": 0, "seconds": 30}}"#)
        let plan = try JSONDecoder.coachDecoder.decode(AutoPlanGeneratedPlan.self, from: Data(Self.generatedPlan(season: season).utf8))
        let outline = try XCTUnwrap(plan.seasonOutline)
        XCTAssertEqual(outline.weeks[0].runs, 4)
        XCTAssertEqual(outline.weeks[0].hardRunTexts, ["25 min steady"])
        XCTAssertEqual(outline.weeks[1].hardRunTexts, ["Timed 5K"])
        XCTAssertEqual(outline.weeks.map { SeasonTrack.hardRuns.amount(in: $0)?.high }, [4.3, 5, nil], "As the coach counts them, at the athlete's own pace")
        XCTAssertEqual(outline.usualWeekKm, .init(low: 45, high: 70))
        XCTAssertEqual(outline.heldBackBy, "Your calf is still sore.")
        XCTAssertEqual(outline.evidence?.first?.sources.map(\.site), ["example.org"])
        XCTAssertEqual(plan.sketch?[1].hardRun?.text, "8 × 30 sec uphill")
    }

    /// Only a web page opens from the half year.
    func testASourceOnlyOpensAWebPage() {
        func page(_ url: String) -> URL? { SeasonOutline.Evidence.Source(title: "Page", url: url).page }
        XCTAssertNotNil(page("https://example.org/a%20plan.pdf#page=5"))
        for url in ["", "file:///etc/hosts", "fitnessapp://open", "not a page"] { XCTAssertNil(page(url), url) }
    }

    func testAHardRunIsWrittenLikeTheWorkoutItself() {
        func text(_ effort: String, _ repeats: Int, meters: Int = 0, seconds: Int = 0) -> String {
            SeasonOutline.HardRun(effort: effort, repeats: repeats, meters: meters, seconds: seconds).text
        }
        XCTAssertEqual(text("fast", 8, meters: 100), "8 × 100 m fast")
        XCTAssertEqual(text("threshold", 3, meters: 1_600), "3 × \(1.6.formatted()) km tempo")
        XCTAssertEqual(text("five_k", 6, meters: 400), "6 × 400 m at 5K effort")
        XCTAssertEqual(text("steady", 1, seconds: 1_500), "25 min steady")
        XCTAssertEqual(text("hills", 8, seconds: 45), "8 × 45 sec uphill")
        XCTAssertEqual(text("altitude", 2, meters: 2_000), "2 × 2 km", "A word of a later version of the coach")
    }

    func testAHalfYearTheAppCannotReadNeverHoldsThePlanBack() throws {
        for season in ["", #""seasonOutline": null, "#, #""seasonOutline": {"weeks": "later"}, "sketch": 4, "#] {
            let plan = try JSONDecoder.coachDecoder.decode(AutoPlanGeneratedPlan.self, from: Data(Self.generatedPlan(season: season).utf8))
            XCTAssertEqual(plan.planRevisionId, "rev", season)
            XCTAssertNil(plan.seasonOutline, season)
            XCTAssertNil(plan.sketch, season)
        }
    }

    /// A later version of the coach can write it in a way this app cannot read. Better the half year of
    /// yesterday than none.
    func testAHalfYearTheAppCannotReadLeavesTheLastOneItCould() throws {
        func plan(_ season: String) throws -> AutoPlanGeneratedPlan {
            try JSONDecoder.coachDecoder.decode(AutoPlanGeneratedPlan.self, from: Data(Self.generatedPlan(season: season).utf8))
        }
        let profile = makeProfile()
        let readable = try plan(Self.season)
        let halfARepetition = Self.season.replacingOccurrences(
            of: #""longestRunKm": 7.5,"#, with: #""longestRunKm": 7.5, "hardRuns": [{"effort": "threshold", "repeats": 1.5, "meters": 1000, "seconds": 0}],"#
        )
        XCTAssertNotEqual(halfARepetition, Self.season)
        profile.keepSeason(of: readable)
        for season in [halfARepetition, #""seasonOutline": {"weeks": "later"}, "#] {
            profile.keepSeason(of: try plan(season))
            XCTAssertEqual(profile.season?.outline, readable.seasonOutline, season)
        }
        // None at all is an answer too.
        for season in ["", #""seasonOutline": null, "#] {
            profile.keepSeason(of: readable)
            profile.keepSeason(of: try plan(season))
            XCTAssertNil(profile.season, season)
        }
    }

    func testANumberThatCannotBeRightNeverStopsTheApp() {
        XCTAssertFalse(SeasonTrack.plank.text(.init(low: 240, high: 1e30)).isEmpty)
        let expected = ExpectedResult(title: "Push-ups", now: 30, goal: 100, expected: .init(low: 40, high: 1e30, note: ""))
        XCTAssertTrue(expected.value.hasPrefix("40"))
    }

    func testTheHalfYearStaysWithThePlanItCameWith() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let profile = makeProfile()
        container.mainContext.insert(profile)
        var plan = try JSONDecoder.coachDecoder.decode(AutoPlanGeneratedPlan.self, from: Data(Self.generatedPlan(season: Self.season).utf8))

        profile.keepSeason(of: plan)
        XCTAssertEqual(profile.season?.outline, plan.seasonOutline)
        XCTAssertEqual(profile.season?.sketch, plan.sketch)

        // The coach has none tonight: an old one would only mislead.
        let outline = plan.seasonOutline
        plan.seasonOutline = nil
        profile.keepSeason(of: plan)
        XCTAssertNil(profile.season)

        plan.seasonOutline = outline
        profile.keepSeason(of: plan)
        XCTAssertNotNil(profile.season)
        try startNewPlan(with: PlanInputs(), profile: profile, in: container.mainContext, now: date(2026, 12, 24, hour: 16), calendar: calendar)
        XCTAssertNil(profile.season, "Another plan, also when it starts on the same day")
    }

    /// A race that was changed or taken out: its weeks and flags would only mislead until the next plan.
    func testTheHalfYearOnlyCountsForTheRaceItLeadsTo() {
        let profile = makeProfile()
        var outline = outline()
        outline.basis.race = .init(day: "2028-12-23", distanceKm: 5)
        profile.season = SeasonPlan(outline: outline, sketch: [])
        func counts(_ race: RaceGoal?) -> Bool { profile.season(for: race, calendar: calendar) != nil }
        let race = RaceGoal(raceDate: date(2028, 12, 23, hour: 15), distanceKm: 5, goalSeconds: 1_050, calendar: calendar)
        XCTAssertTrue(counts(race))
        race.goalSeconds = 1_000
        XCTAssertTrue(counts(race), "Another time over the same distance keeps the weeks")
        race.setDay(date(2028, 12, 24, hour: 1), calendar: calendar)
        XCTAssertFalse(counts(race), "One day later is another race day")
        race.setDay(date(2028, 12, 22, hour: 23), calendar: calendar)
        XCTAssertFalse(counts(race))
        race.setDay(date(2027, 5, 15), calendar: calendar)
        XCTAssertFalse(counts(race))
        race.setDay(date(2028, 12, 23), calendar: calendar)
        race.distanceKm = 10
        XCTAssertFalse(counts(race))
        XCTAssertFalse(counts(nil))
    }

    /// Far to the east the moment that was picked at home is already the next day, and far to the west still the
    /// day before. The race stays on the day that was chosen, and so does the half year, also after the coach
    /// went over it on the trip.
    func testATripToAnotherTimeZoneKeepsTheRaceDayAndTheHalfYear() {
        let profile = makeProfile()
        var outline = outline()
        outline.basis.race = .init(day: "2028-12-23", distanceKm: 5)
        profile.season = SeasonPlan(outline: outline, sketch: [])
        for hour in [1, 18] {
            calendar.timeZone = TimeZone(identifier: "Europe/Amsterdam")!
            let race = RaceGoal(raceDate: date(2028, 12, 23, hour: hour), distanceKm: 5, calendar: calendar)
            for zone in ["Europe/Amsterdam", "Asia/Tokyo", "Pacific/Honolulu"] {
                calendar.timeZone = TimeZone(identifier: zone)!
                XCTAssertEqual(race.day(calendar: calendar), date(2028, 12, 23), "\(zone), picked at \(hour)")
                XCTAssertNotNil(profile.season(for: race, calendar: calendar), "\(zone), picked at \(hour)")
            }
        }
    }

    /// Until this version the app only kept the moment.
    func testARaceFromBeforeGetsItsDayWhenTheAppOpens() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let evening = try XCTUnwrap(Calendar.current.day("2027-05-15")).addingTimeInterval(20 * 3_600)
        let race = RaceGoal(raceDate: evening, distanceKm: 5)
        race.chosenDay = ""
        container.mainContext.insert(race)
        XCTAssertEqual(race.day(), Calendar.current.day("2027-05-15"))
        keepRaceDay(in: container.mainContext)
        XCTAssertEqual(race.chosenDay, "2027-05-15")
        XCTAssertFalse(container.mainContext.hasChanges)
    }

    /// The sketch has the day that was chosen at home, so the calendar has one race day and not two.
    func testARaceHasOneDayOnATrip() {
        let race = RaceGoal(name: "Trail", raceDate: date(2027, 2, 6, hour: 18), distanceKm: 50, calendar: calendar)
        var outline = outline()
        outline.basis.race = .init(day: "2027-02-06", distanceKm: 50)
        calendar.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let training = TrainingCalendar(
            sessions: [], race: race, season: SeasonPlan(outline: outline, sketch: [sketch("2027-02-06", run: "race")]), planStart: date(2026, 12, 30),
            today: date(2026, 12, 30, hour: 9), calendar: calendar
        )
        XCTAssertEqual((5...8).filter { training.day(date(2027, 2, $0)).marks == [.flag] }, [6])
        XCTAssertNotNil(training.day(date(2027, 2, 6)).race)
        XCTAssertEqual(CalendarWords(training: training).countdown, "38 days to Trail")
    }

    /// The training weeks count from this day, so a trip must not move it.
    func testTheCoachHearsTheDayThePlanStartedOnAlsoFromAnotherTimeZone() throws {
        let profile = makeProfile()
        // As it reads a few time zones to the west of where the plan was started.
        let day = try XCTUnwrap(Calendar.current.day("2026-12-24"))
        profile.planBlockStartedAt = day.addingTimeInterval(-3_600)
        func sentDay() -> Date? {
            makeCoachRequest(profile: profile, modelID: CoachModelCatalog.defaultModelID, logs: [], sessions: []).planBlockStartedAt
        }
        XCTAssertEqual(sentDay(), Calendar.current.day("2026-12-23"), "Without a half year only the moment is known")
        profile.season = SeasonPlan(outline: outline(), sketch: [])
        XCTAssertEqual(sentDay(), day)
        // The half year of the plan before says nothing about this one, also when that started a day earlier.
        profile.planBlockStartedAt = day.addingTimeInterval(86_400)
        XCTAssertEqual(sentDay(), Calendar.current.day("2026-12-25"))
    }

    /// The last weeks count back from the race, so a trip must not move its day either.
    func testTheCoachHearsTheRaceDayThatWasChosenAtHome() throws {
        let profile = makeProfile()
        // Chosen in Tokyo for the 6th, early in the morning. In Europe that moment is still the 5th.
        var home = Calendar(identifier: .gregorian)
        home.timeZone = try XCTUnwrap(TimeZone(identifier: "Asia/Tokyo"))
        let race = RaceGoal(name: "Trail", raceDate: try XCTUnwrap(home.day("2027-02-06")).addingTimeInterval(2 * 3_600), distanceKm: 50, calendar: home)
        let request = makeCoachRequest(profile: profile, modelID: CoachModelCatalog.defaultModelID, logs: [], sessions: [], raceGoal: race)
        XCTAssertEqual(request.running?.raceGoal.raceDate, Calendar.current.day("2027-02-06"))
    }

    // MARK: On the calendar

    func testTheSketchOnlyFillsDaysTheCoachHasYetToPlan() {
        let own = WorkoutSession(scheduledDate: date(2027, 1, 7, hour: 7), title: "Own session", weekIndex: 0, focus: .core, summary: "")
        let training = make([own], sketch: [
            sketch("2026-12-31", run: "easy"), sketch("2027-01-05", run: "easy"), sketch("2027-01-06", run: "quality", strength: true),
            sketch("2027-01-07", run: "easy"), sketch("2027-01-16", run: "timed_5k")
        ])
        XCTAssertEqual(training.plannedThrough, date(2027, 1, 7))
        XCTAssertNil(training.day(date(2026, 12, 31)).sketch, "The plan says it is a rest day")
        XCTAssertNil(training.day(date(2027, 1, 7)).sketch, "There is a real session on it")
        XCTAssertEqual(training.day(date(2027, 1, 16)).sketch?.run, "timed_5k")
        XCTAssertTrue(training.day(date(2027, 1, 16)).isEmpty, "A sketch is not a workout")
        // Behind the sketch the days of the timed 5Ks are known all the same.
        XCTAssertEqual(training.day(date(2027, 3, 13)).sketch, sketch("2027-03-13", run: "timed_5k"))
        XCTAssertNil(training.day(date(2027, 3, 14)).sketch)
        // It never reaches the list, and a week does not count it.
        XCTAssertEqual(training.weeks.last?.days.last?.date, date(2027, 1, 7))
        XCTAssertEqual(training.weeks(ofMonth: date(2027, 1, 1))[2].openKm, 0)
    }

    func testAWeekOfTheCalendarFindsItsTrainingWeek() {
        let january = date(2027, 1, 1)
        XCTAssertEqual(make().weeks(ofMonth: january).map(\.outline?.monday), [
            "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"
        ])
        // Where the calendar starts on Sunday the row holds six of its seven days.
        calendar.firstWeekday = 1
        XCTAssertEqual(make().weeks(ofMonth: january).map(\.outline?.monday).prefix(2), ["2026-12-28", "2027-01-04"])
        XCTAssertEqual(make().outline(on: date(2027, 1, 10))?.monday, "2027-01-04", "A Sunday ends its training week")
        XCTAssertNil(make().outline(on: date(2026, 12, 27)))
    }

    /// A training week starts on Monday, also where a row of the month starts on Sunday or Saturday.
    func testADayShowsTheTrainingWeekItIsIn() {
        for firstWeekday in [1, 2, 7] {
            calendar.firstWeekday = firstWeekday
            let words = CalendarWords(training: make(sketch: [
                sketch("2027-01-12", run: "easy"), sketch("2027-01-17", run: "easy"), sketch("2027-01-18", run: "easy"), sketch("2027-01-19", run: "easy"),
                sketch("2027-01-21", run: "easy")
            ]))
            let sunday = words.sketch(on: date(2027, 1, 17))
            XCTAssertEqual(sunday?.week.start, date(2027, 1, 11), "\(firstWeekday)")
            XCTAssertEqual(sunday?.week.days.last?.date, date(2027, 1, 17), "\(firstWeekday)")
            XCTAssertEqual(sunday?.sketch.detail, "easier week, sketch", "\(firstWeekday)")
            XCTAssertEqual(sunday?.sketch.rows.first?.lines, ["3 runs"], "\(firstWeekday)")
            XCTAssertEqual(words.sketch(on: date(2027, 1, 18))?.week.start, date(2027, 1, 18), "\(firstWeekday)")
            XCTAssertNil(words.sketch(on: date(2026, 12, 31)), "The plan says what is on it")
            XCTAssertNil(words.sketch(on: nil))
        }
    }

    func testADayOfATestShowsTheStrengthOnItAsWell() {
        let test = WorkoutSession(
            scheduledDate: date(2027, 1, 2, hour: 7), title: "5K test", weekIndex: 0, focus: .mixed, summary: "", discipline: .running, runKind: .tempo,
            plannedDistanceKm: 8
        )
        let core = WorkoutSession(scheduledDate: date(2027, 1, 2, hour: 7), title: "Core", weekIndex: 0, focus: .core, summary: "")
        let training = make([test, core], race: RaceGoal(name: "Trail", raceDate: date(2027, 2, 6, hour: 9), distanceKm: 50, calendar: calendar), sketch: [
            sketch("2027-01-12", run: "easy", strength: true), sketch("2027-01-16", run: "timed_5k", strength: true), sketch("2027-01-17", strength: true),
            sketch("2027-02-06", run: "race")
        ])
        func marks(_ month: Int, _ day: Int) -> [DayMark] { training.day(date(2027, month, day)).marks }
        XCTAssertEqual(marks(1, 2), [.flag, .workout(isRun: false, state: .open)])
        XCTAssertEqual(marks(1, 12), [.workout(isRun: true, state: nil), .workout(isRun: false, state: nil)])
        XCTAssertEqual(marks(1, 16), [.flag, .workout(isRun: false, state: nil)], "The flag takes the place of the runner")
        XCTAssertEqual(marks(1, 17), [.workout(isRun: false, state: nil)])
        XCTAssertEqual(marks(2, 6), [.flag])
        XCTAssertEqual(marks(1, 13), [])
    }

    func testTheMonthsGoOnToTheEndOfTheHalfYear() {
        let race = RaceGoal(name: "Trail 50", raceDate: date(2027, 2, 20, hour: 9), distanceKm: 50, calendar: calendar)
        XCTAssertEqual(make(race: race).months.last, date(2027, 3, 1), "The weeks after the race are in it as well")
        XCTAssertEqual(make(race: race, season: false).months.last, date(2027, 2, 1))
        race.setDay(date(2027, 5, 15, hour: 9), calendar: calendar)
        XCTAssertEqual(make(race: race).months.last, date(2027, 5, 1))
    }

    /// "Now" would stand under a week of half a year ago.
    func testAHalfYearThatIsOverIsNotShown() {
        func weeks(on day: Date) -> [SeasonWeek] {
            TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline(), sketch: []), today: day, calendar: calendar).seasonWeeks
        }
        XCTAssertEqual(weeks(on: date(2027, 3, 14)).count, 11, "The last Sunday of it")
        XCTAssertEqual(weeks(on: date(2027, 3, 15)), [])
    }

    func testAnEventThisVersionDoesNotKnowIsLeftOut() {
        var outline = outline()
        outline.weeks[1].events = [.init(kind: "training_camp", date: "2027-01-06", name: "Camp")]
        let words = CalendarWords(training: TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: today, calendar: calendar))
        let week = words.training.seasonWeeks[1]
        XCTAssertEqual(words.contents(of: week, .running), "Longest 8 km")
        XCTAssertEqual(words.sketch(of: words.training.weeks(ofMonth: date(2027, 1, 1))[1])?.rows.map(\.icon), [.run, .strength])
    }

    func testAWeekAheadShowsWhatToExpect() {
        let run = WorkoutSession(
            scheduledDate: date(2027, 1, 5, hour: 7), title: "Easy", weekIndex: 0, focus: .mixed, summary: "", discipline: .running, runKind: .easy,
            plannedDistanceKm: 6
        )
        let training = make([run])
        let words = CalendarWords(training: training)
        let weeks = training.weeks(ofMonth: date(2027, 1, 1))
        // Only Monday and Tuesday are planned: their 6 km would say little about the week.
        XCTAssertEqual(words.distance(of: weeks[1]), WeekDistance(km: "18–20", text: "18–20 km expected", isPlanned: true))
        XCTAssertEqual(words.distance(of: weeks[2]), WeekDistance(km: "15–17", note: "easier", text: "15–17 km expected, easier week", isPlanned: true))
        XCTAssertNil(words.distance(of: training.weeks(ofMonth: date(2027, 7, 1))[3]), "After the half year")

        XCTAssertEqual(words.summary(ofMonth: date(2027, 1, 1)), "15–22 km a week")
        XCTAssertEqual(words.summary(ofMonth: date(2027, 9, 1)), "")
        XCTAssertEqual(words.emptyText(on: date(2027, 9, 1)), "Not planned yet. The coach plans 6 days ahead.")
    }

    func testAMonthOpensWithWhatThereIsToExpect() {
        let race = RaceGoal(name: "Trail 50", raceDate: date(2027, 5, 15, hour: 9), distanceKm: 50, calendar: calendar)
        let training = make(race: race)
        func first(_ year: Int, _ month: Int) -> Date? { training.firstChoice(ofMonth: date(year, month, 1)) }
        XCTAssertEqual(first(2026, 12), today)
        XCTAssertEqual(first(2027, 1), date(2027, 1, 16), "The timed 5K")
        XCTAssertEqual(first(2027, 2), date(2027, 2, 1), "Its first week; the timed 5K of March is in sight, but not in it")
        XCTAssertEqual(first(2027, 5), date(2027, 5, 15), "The race")
        XCTAssertNil(first(2027, 4), "Behind the half year")
        XCTAssertNil(first(2026, 11))
        XCTAssertEqual(make(season: false).firstChoice(ofMonth: date(2027, 1, 1)), nil)
    }

    func testTheCountdownComesFromTheHalfYear() {
        let goal = RaceGoal(name: "5K", raceDate: date(2028, 12, 23), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_725, calendar: calendar)
        func countdown(_ sessions: [WorkoutSession] = [], race: RaceGoal? = goal, season: Bool = true) -> String? {
            CalendarWords(training: make(sessions, race: race, season: season)).countdown
        }
        XCTAssertEqual(countdown(), "17 days to your first timed 5K")
        XCTAssertNil(countdown(season: false), "Nobody knows yet")
        // Once it is planned, the plan knows best.
        let test = WorkoutSession(
            scheduledDate: date(2027, 1, 2, hour: 7), title: "5K test", weekIndex: 0, focus: .mixed, summary: "", discipline: .running, runKind: .tempo,
            plannedDistanceKm: 8
        )
        XCTAssertEqual(countdown([test]), "3 days to your first timed 5K")
        test.scheduledDate = date(2026, 12, 31, hour: 7)
        XCTAssertEqual(countdown([test]), "Tomorrow: your first timed 5K")
        test.scheduledDate = date(2026, 12, 30, hour: 7)
        XCTAssertEqual(countdown([test]), "Today: your first timed 5K")
        // Done today: the next one counts.
        test.status = .completed
        goal.currentMeasuredAt = today
        XCTAssertEqual(countdown([test]), "17 days to your next timed 5K")

        // Any other race has its own day.
        let trail = RaceGoal(name: "Trail 50", raceDate: date(2027, 4, 11, hour: 9), distanceKm: 50, calendar: calendar)
        XCTAssertEqual(countdown(race: trail, season: false), "102 days to Trail 50")
        trail.setDay(date(2026, 12, 1), calendar: calendar)
        XCTAssertNil(countdown(race: trail), "It is behind you")
        XCTAssertNil(countdown(race: nil))
    }

    func testAWeekOfTheHalfYearKnowsWhatWasDoneInIt() {
        func strength(_ status: SessionStatus, on day: Date) -> WorkoutSession {
            WorkoutSession(scheduledDate: day, title: "Strength", weekIndex: 0, focus: .mixed, status: status, summary: "")
        }
        func work(_ session: WorkoutSession, _ exercise: ExerciseKind, _ sets: Int, reps: Int = 0, seconds: Int = 0) -> SetPrescription {
            SetPrescription(
                sessionId: session.id, blockId: UUID(), orderIndex: 0, exercise: exercise, sets: sets, targetReps: reps, targetSeconds: seconds, restSeconds: 60, intensity: ""
            )
        }
        let done = strength(.completed, on: date(2026, 12, 28, hour: 7))
        let half = strength(.partial, on: date(2026, 12, 29, hour: 7))
        let open = strength(.planned, on: date(2027, 1, 1, hour: 7))
        let missed = strength(.missed, on: date(2026, 12, 28, hour: 18))
        let run = RunLog(sessionId: RunLog.unattachedSessionId, completedAt: date(2026, 12, 29, hour: 8), distanceKm: 7.4, movingSeconds: 2_700, garminActivityId: "run")
        let training = TrainingCalendar(
            sessions: [done, half, open, missed],
            prescriptions: [
                work(done, .pushUp, 4, reps: 12), work(done, .pullUp, 5, reps: 3), work(done, .plank, 3, seconds: 40), work(done, .diamondPushUp, 3, reps: 8),
                work(half, .pushUp, 4, reps: 10), work(half, .pullUp, 5, reps: 1), work(half, .pullUp, 3, reps: 3),
                work(open, .pushUp, 5, reps: 12), work(missed, .pullUp, 5, reps: 3)
            ],
            runLogs: [run], season: SeasonPlan(outline: outline(), sketch: []), planStart: today, today: today, calendar: calendar
        )
        let weeks = training.seasonWeeks
        XCTAssertEqual(weeks.map(\.start).first, date(2026, 12, 28))
        XCTAssertEqual(weeks.count, 11)
        // Half a session counts half, as in the coach's own count (5 and 9 become 3 and 5); only the strict exercise itself counts.
        XCTAssertEqual(weeks[0].done, [.running: 7.4, .hardRuns: 0, .pushUps: 68, .pullUps: 23, .plank: 120])
        XCTAssertEqual(weeks[1].done, [:], "Nothing was done in a week ahead")
        XCTAssertEqual(weeks[0].block?.to, "2027-01-11")
        XCTAssertNil(weeks[3].block, "The outline has no block for it")
        XCTAssertEqual(make(season: false).seasonWeeks, [])
    }

    func testTheHalfYearStartsWithTheBlockThatIsUnderWay() {
        var outline = outline()
        outline.blocks[0].from = "2027-01-04"
        let training = TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: date(2027, 1, 12), calendar: calendar)
        XCTAssertEqual(training.seasonWeeks.first?.outline.monday, "2027-01-04")
    }

    /// A plan that starts from Friday on counts its weeks from the next Monday.
    func testNoWeekIsNowBeforeTheFirstOne() {
        func weeks(on day: Date) -> [SeasonWeek] {
            TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline(), sketch: []), today: day, calendar: calendar).seasonWeeks
        }
        let before = weeks(on: date(2026, 12, 26)), during = weeks(on: date(2027, 1, 12))
        XCTAssertNil(before.current(on: date(2026, 12, 26)))
        XCTAssertEqual(during.current(on: date(2027, 1, 12)), 2)
        // The second week starts in January, the sixth in February and the tenth in March.
        XCTAssertEqual(before.monthStarts(now: nil, calendar: calendar), [1, 5, 9])
        XCTAssertEqual(during.monthStarts(now: 2, calendar: calendar), [5, 9], "\"Now\" takes the room of January")
    }

    /// As the coach rounds it: 5.25 km is 5.3.
    func testKilometresAreRoundedLikeTheCoachDoes() {
        XCTAssertEqual(SeasonTrack.running.number(5.25), 5.3.formatted())
        XCTAssertEqual(runDistanceText(km: 5.25), "\(5.3.formatted()) km")
        XCTAssertEqual(rangeText(.init(low: 5.25, high: 6.75)), "\(5.3.formatted())–\(6.8.formatted())")
        XCTAssertEqual(SeasonTrack.running.number(18), "18")
    }

    func testWeeksWithTheSameAimAreOnePhase() {
        var outline = outline()
        for (index, focus) in ["aerobic_base", "aerobic_base", "aerobic_base", "threshold", "threshold", "speed", "speed", "test", "aerobic_base"].enumerated() {
            outline.weeks[index].focus = focus
        }
        outline.weeks.removeLast(2)
        let weeks = TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: today, calendar: calendar).seasonWeeks
        XCTAssertEqual(SeasonTrack.running.phases(in: weeks), [
            SeasonPhase(title: "Base", weeks: 0..<3), SeasonPhase(title: "Tempo", weeks: 3..<5), SeasonPhase(title: "Speed", weeks: 5..<8), SeasonPhase(title: "Base", weeks: 8..<9)
        ], "The timed 5K closes the fast weeks")
        XCTAssertEqual(SeasonTrack.pullUps.phases(in: weeks), [SeasonPhase(title: "Hard sets", weeks: 0..<3), SeasonPhase(title: "", weeks: 3..<9)])
        XCTAssertEqual(SeasonTrack.plank.phases(in: weeks).first?.title, "Long holds")
    }

    /// Three weeks are about 30 points wide on a small phone: room for five letters, on two lines.
    func testTheAimOfAFewWeeksFitsOverThem() {
        var outline = outline()
        func aims(_ track: SeasonTrack) -> [String] {
            ["strength", "volume", "density", "long_sets", "hold"].map { focus in
                outline.blocks[0].choice?.strengthFocus = .init(pullUps: focus, pushUps: focus, plankSeconds: focus)
                return track.aim(of: TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: today, calendar: calendar).seasonWeeks[0])
            }
        }
        XCTAssertEqual(aims(.pullUps), ["Hard sets", "More reps", "Short rests", "Long sets", "Keep up"])
        XCTAssertEqual(aims(.pushUps), aims(.pullUps))
        XCTAssertEqual(aims(.plank), ["Hard holds", "More time", "Short rests", "Long holds", "Keep up"])
        XCTAssertTrue((aims(.pullUps) + aims(.plank)).flatMap { $0.split(separator: " ") }.allSatisfy { $0.count <= 5 })
    }

    func testTheAmountsAreWrittenTheWayTheyAreTrained() {
        XCTAssertEqual(SeasonTrack.running.text(.init(low: 16, high: 18)), "16–18 km")
        XCTAssertEqual(SeasonTrack.pushUps.text(.init(low: 145, high: 175)), "145–175")
        XCTAssertEqual(SeasonTrack.pullUps.text(.init(low: 24, high: 24)), "24")
        XCTAssertEqual(SeasonTrack.plank.text(.init(low: 240, high: 290)), "4:00–4:50")
        // Two lines behind the bars, on round numbers, the second one near the top.
        XCTAssertEqual([18, 36, 85].map(SeasonTrack.running.axis), [[10, 20], [20, 40], [40, 80]])
        XCTAssertEqual([45, 175, 315].map(SeasonTrack.pushUps.axis), [[25, 50], [100, 200], [150, 300]])
        XCTAssertEqual([290, 430, 630].map(SeasonTrack.plank.axis), [[150, 300], [240, 480], [300, 600]], "On whole and half minutes")
    }

    func testTheChosenWeekSaysWhereItStandsAndWhatIsInIt() {
        let words = laidOut(withHardRuns())
        let weeks = words.training.seasonWeeks
        XCTAssertEqual(words.name(of: weeks[0]), "This week, building week 1 of 2")
        XCTAssertEqual(words.name(of: weeks[1]), "Next week, building week 2 of 2")
        XCTAssertEqual(words.name(of: weeks[2]), "\(weekRangeText(weeks[2].start)), easier week")
        XCTAssertEqual(words.name(of: weeks[7]), weekRangeText(weeks[7].start), "The outline has no block for it, so no cycle")

        XCTAssertEqual(words.contents(of: weeks[1], .running), "4 runs, longest 8 km, hard run 8 × 100 m fast")
        XCTAssertEqual(words.contents(of: weeks[2], .running), "4 runs, timed 5K on Saturday", "It takes the place of the long run, and it is the hard run of its week")
        XCTAssertEqual(words.contents(of: weeks[5], .running), "4 runs, longest 8 km, hard runs 4 × 1 km tempo and 6 × 200 m fast")
        XCTAssertEqual(words.contents(of: weeks[7], .running), "Longest 8 km", "Nothing about the runs of a week of before the coach planned them")
        XCTAssertEqual(words.contents(of: weeks[7], .pushUps), "Test of pull-ups and push-ups")
        XCTAssertEqual(words.contents(of: weeks[2], .plank), "", "A timed 5K is no strength test")

        var outline = withHardRuns()
        (outline.weeks[1].hardRuns, outline.weeks[1].hardKm) = ([], 0)
        outline.weeks[2].hardRuns = [.init(effort: "fast", repeats: 6, meters: 100, seconds: 0)]
        outline.weeks[3].runs = 0
        let other = laidOut(outline)
        XCTAssertEqual((1...3).map { other.contents(of: other.training.seasonWeeks[$0], .running) }, [
            "4 runs, longest 8 km, no hard run", "4 runs, timed 5K on Saturday, hard run 6 × 100 m fast", "No runs"
        ])
        outline.weeks[1].hardRuns = [("hills", 6), ("threshold", 3), ("fast", 4)].map { .init(effort: $0, repeats: $1, meters: 200, seconds: 0) }
        XCTAssertEqual(laidOut(outline).contents(of: laidOut(outline).training.seasonWeeks[1], .running), "4 runs, longest 8 km, hard runs 6 × 200 m uphill, 3 × 200 m tempo and 4 × 200 m fast")
    }

    func testALineNeverEndsInsideAnAmount() {
        XCTAssertEqual(
            keepingAmountsTogether("5 runs, longest 9,5 km, hard runs 3 to 4 × 800 m at 5K effort and 8 × 30 sec uphill").split(separator: " ").map(String.init),
            ["5", "runs,", "longest", "9,5\u{00A0}km,", "hard", "runs", "3\u{00A0}to\u{00A0}4\u{00A0}×\u{00A0}800\u{00A0}m", "at", "5K", "effort", "and", "8\u{00A0}×\u{00A0}30\u{00A0}sec", "uphill"]
        )
        XCTAssertEqual(keepingAmountsTogether("25 min tempo on 16 May, building week 2 of 3"), "25\u{00A0}min tempo on 16 May, building week 2 of 3")
    }

    // MARK: This week, as the plan has it

    private func easyRun(_ day: Date, km: Double, strides: Bool = false, status: SessionStatus = .planned) -> WorkoutSession {
        WorkoutSession(
            scheduledDate: day, title: "Easy run", weekIndex: 0, focus: .mixed, status: status, summary: "", estimatedDurationMinutes: Int(km * 6.5), discipline: .running,
            runKind: .easy, plannedDistanceKm: km, runSteps: !strides ? [] : [
                .init(kind: "run", meters: 3_000), .init(kind: "stride", meters: 80, seconds: 20), .init(kind: "recover", meters: 200), .init(kind: "stride", meters: 80, seconds: 20),
                .init(kind: "run", meters: 1_640)
            ]
        )
    }

    /// Today and the month show the exact plan of this week, so the half year says the same: what was done and what is still open.
    func testAWeekThatIsPlannedToItsEndIsTheWeekOfThePlan() {
        let tempo = tempoRun(date(2026, 12, 29, hour: 7))
        let runs = [
            tempo, easyRun(date(2026, 12, 28, hour: 7), km: 4, status: .missed), easyRun(date(2027, 1, 1, hour: 7), km: 5, strides: true),
            easyRun(date(2027, 1, 2, hour: 7), km: 7.2), easyRun(date(2027, 1, 5, hour: 7), km: 9)
        ]
        let split: [(kind: String, meters: Int, seconds: Double)] = [("warmup", 2_000, 800), ("work", 1_000, 330), ("recover", 300, 130), ("work", 1_000, 330), ("cooldown", 1_800, 720)]
        let words = laidOut(withHardRuns(), runs, runLogs: [log(of: tempo, km: 6.1, split)])
        let weeks = words.training.seasonWeeks
        XCTAssertEqual(SeasonTrack.running.amount(in: weeks[0].outline).map(SeasonTrack.running.text), runDistanceText(km: 18.3), "6.1 done, 5 and 7.2 still open, and nothing for the one that was missed")
        XCTAssertEqual(words.contents(of: weeks[0], .running), "3 runs, longest \(runDistanceText(km: 7.2)), hard runs 2 × 1 km tempo and 2 × 20 sec fast")
        XCTAssertEqual(words.name(of: weeks[0]), "This week, building week 1 of 2", "Where it stands is what the half year knows")
        XCTAssertEqual(weeks[0].outline.hardKm ?? 0, 2.15, accuracy: 0.05)
        XCTAssertEqual(weeks[0].done[.hardRuns] ?? 0, 2, accuracy: 0.01)
        XCTAssertEqual(weeks[1].outline, withHardRuns().weeks[1], "Its last days are not planned yet")
        XCTAssertEqual(words.seasonParts[0].weeks[0], weeks[0], "The table has the same week")
    }

    func testTheStrengthOfThisWeekIsWhatThePlanHas() {
        func strength(_ status: SessionStatus, _ day: Date) -> WorkoutSession {
            WorkoutSession(scheduledDate: day, title: "Strength", weekIndex: 0, focus: .mixed, status: status, summary: "")
        }
        let sessions = [
            strength(.completed, date(2026, 12, 28, hour: 7)), strength(.partial, date(2026, 12, 29, hour: 7)), strength(.planned, date(2027, 1, 1, hour: 7)),
            strength(.missed, date(2026, 12, 28, hour: 18))
        ]
        let training = TrainingCalendar(
            sessions: sessions, prescriptions: sessions.map { SetPrescription(sessionId: $0.id, blockId: UUID(), orderIndex: 0, exercise: .pushUp, sets: 5, targetReps: 10, restSeconds: 60, intensity: "") },
            season: SeasonPlan(outline: withHardRuns(), sketch: []), planStart: today, today: today, calendar: calendar
        )
        let week = training.seasonWeeks[0]
        XCTAssertEqual(week.outline.pushUps, .init(low: 125, high: 125), "50 done, half of 50, and 50 to come")
        XCTAssertEqual(week.done[.pushUps], 75)
        XCTAssertEqual(week.outline.pullUps, .init(low: 0, high: 0), "The plan has none this week")
        XCTAssertEqual(CalendarWords(training: training).contents(of: week, .running), "No runs")
    }

    func testAWeekKeepsItsOutlineUntilThePlanHasAllOfIt() {
        let runs = [easyRun(date(2026, 12, 29, hour: 7), km: 6, status: .completed), easyRun(date(2026, 12, 31, hour: 7), km: 5)]
        func first(on day: Date, _ sessions: [WorkoutSession], planStart: Date?) -> SeasonOutline.Week? {
            TrainingCalendar(
                sessions: sessions, season: SeasonPlan(outline: withHardRuns(), sketch: []), planStart: planStart, today: day, calendar: calendar
            ).seasonWeeks.first?.outline
        }
        let outlined = withHardRuns().weeks[0]
        XCTAssertEqual(first(on: date(2026, 12, 30), runs, planStart: date(2026, 12, 27)), outlined, "Planned to Saturday")
        XCTAssertNotEqual(first(on: date(2026, 12, 30), runs, planStart: date(2026, 12, 28)), outlined, "And to Sunday")
        XCTAssertEqual(first(on: date(2026, 12, 30), [], planStart: date(2026, 12, 28)), outlined, "A plan without anything in it")
        XCTAssertEqual(first(on: date(2027, 1, 4), runs, planStart: date(2027, 1, 4)), outlined, "A week that is over was planned like this")
    }

    /// Or else this week alone would fill a chart and a column that are empty for all the others.
    func testAHalfYearWithoutHardRunsGetsNoneForThisWeekEither() {
        let tempo = tempoRun(date(2026, 12, 31, hour: 7), .planned)
        let week = laidOut(outline(), [tempo]).training.seasonWeeks[0].outline
        XCTAssertEqual(week.km, .init(low: 6, high: 6))
        XCTAssertNil(week.runs)
        XCTAssertNil(week.hardRuns)
        XCTAssertNil(week.hardKm)
    }

    /// The month and the half year are two views of the same week.
    func testTheMonthAndTheHalfYearCountThisWeekTheSame() {
        let runs = [
            easyRun(date(2026, 12, 29, hour: 7), km: 6, status: .completed), easyRun(date(2026, 12, 30, hour: 7), km: 4, status: .partial),
            easyRun(date(2026, 12, 31, hour: 7), km: 5), easyRun(date(2027, 1, 3, hour: 7), km: 8.4), easyRun(date(2026, 12, 28, hour: 7), km: 7, status: .missed)
        ]
        let logs = [log(of: runs[0], km: 6.3), log(of: runs[1], km: 2.1), log(on: date(2026, 12, 30, hour: 19), km: 3.2)]
        let words = laidOut(withHardRuns(), runs, runLogs: logs)
        let month = words.training.weeks(ofMonth: date(2027, 1, 1))[0]
        XCTAssertEqual(month.ranKm + month.openKm, 25, accuracy: 0.001)
        XCTAssertEqual(words.training.seasonWeeks[0].outline.km?.high ?? 0, month.ranKm + month.openKm, accuracy: 0.001)
        XCTAssertEqual(words.contents(of: words.training.seasonWeeks[0], .running), "5 runs, longest \(runDistanceText(km: 8.4)), no hard run", "The one outside the plan is a run as well")
    }

    func testAWeekInWhichEverythingWasMissedHoldsNothingAnyMore() {
        let runs = [easyRun(date(2026, 12, 28, hour: 7), km: 4, status: .missed), easyRun(date(2026, 12, 29, hour: 7), km: 7, status: .missed)]
        let words = laidOut(withHardRuns(), runs)
        XCTAssertEqual(words.training.seasonWeeks[0].outline.km, .init(low: 0, high: 0), "And not what the half year had for it")
        XCTAssertEqual(words.contents(of: words.training.seasonWeeks[0], .running), "No runs")
    }

    /// The runs of a week are the ones behind its kilometres, on the day they were run.
    func testThisWeekCountsTheRunsItsKilometresComeFrom() {
        func contents(_ runs: [WorkoutSession], _ logs: [RunLog]) -> String {
            let words = laidOut(withHardRuns(), runs, runLogs: logs)
            return words.contents(of: words.training.seasonWeeks[0], .running)
        }
        let open = easyRun(date(2027, 1, 1, hour: 7), km: 5), sunday = easyRun(date(2026, 12, 27, hour: 7), km: 8, status: .completed)
        XCTAssertEqual(contents([sunday, open], [log(of: sunday, on: date(2026, 12, 28, hour: 7), km: 8)]), "2 runs, longest 8 km, no hard run", "Planned for Sunday and run on Monday")
        // The watch has the day, so the distance typed in before it does not count.
        let typed = easyRun(date(2026, 12, 29, hour: 7), km: 10, status: .completed)
        let byHand = RunLog(sessionId: typed.id, completedAt: typed.scheduledDate, distanceKm: 10, movingSeconds: 3_900, source: .manual)
        XCTAssertEqual(contents([typed, open], [byHand, log(on: date(2026, 12, 29, hour: 7), km: 2)]), "2 runs, longest 5 km, no hard run")
    }

    func testAHardRunOutsideThePlanIsNotCalledNone() {
        let split: [(kind: String, meters: Int, seconds: Double)] = [("warmup", 2_000, 800), ("work", 2_000, 660), ("cooldown", 2_000, 800)]
        let words = laidOut(withHardRuns(), [easyRun(date(2027, 1, 1, hour: 7), km: 5)], runLogs: [log(on: date(2026, 12, 29, hour: 7), split)])
        let week = words.training.seasonWeeks[0]
        XCTAssertEqual(SeasonTrack.hardRuns.amount(in: week.outline)?.high ?? 0, 2, accuracy: 0.01)
        XCTAssertEqual(words.contents(of: week, .running), "2 runs, longest 6 km", "The plan has no name for it")
        XCTAssertEqual(words.contents(of: week, .hardRuns), "")
    }

    /// 6 km at 4:00 /km with half an hour on the clock: the time is rounded, the distance is what the plan says.
    func testTheHardKilometresOfAPlannedRunAreNeverMoreThanTheRun() {
        let tempo = WorkoutSession(
            scheduledDate: date(2027, 1, 1, hour: 7), title: "Tempo", weekIndex: 0, focus: .mixed, summary: "", estimatedDurationMinutes: 30, discipline: .running, runKind: .tempo,
            plannedDistanceKm: 6, runTargetType: .pace, runTargetLow: 240, runTargetHigh: 240
        )
        XCTAssertEqual(laidOut(withHardRuns(), [tempo]).training.seasonWeeks[0].outline.hardKm ?? 0, 6, accuracy: 0.01)
    }

    /// The coach can move it: the flag and the words go by the day it is planned on.
    func testTheTimedFiveKOfThisWeekIsWhereThePlanHasIt() {
        let test = WorkoutSession(
            scheduledDate: date(2027, 1, 17, hour: 9), title: "5K test", weekIndex: 0, focus: .mixed, summary: "", discipline: .running, runKind: .intervals, plannedDistanceKm: 8,
            runSteps: [.init(kind: "warmup", meters: 2_000), .init(kind: "work", meters: 5_000), .init(kind: "cooldown", meters: 1_000)]
        )
        func week(_ sessions: [WorkoutSession]) -> (words: CalendarWords, week: SeasonWeek) {
            let words = CalendarWords(training: TrainingCalendar(
                sessions: sessions, season: SeasonPlan(outline: withHardRuns(), sketch: []), planStart: date(2027, 1, 12), today: date(2027, 1, 12), calendar: calendar
            ))
            return (words, words.training.seasonWeeks[2])
        }
        let planned = week([easyRun(date(2027, 1, 14, hour: 7), km: 5), test])
        XCTAssertEqual(planned.words.contents(of: planned.week, .running), "2 runs, timed 5K on \(date(2027, 1, 17).formatted(.dateTime.weekday(.wide)))")
        XCTAssertEqual(SeasonTrack.hardRuns.amount(in: planned.week.outline), .init(low: 5, high: 5), "Counted once")
        let without = week([easyRun(date(2027, 1, 14, hour: 7), km: 5)])
        XCTAssertEqual(without.words.contents(of: without.week, .running), "1 run, longest 5 km, no hard run", "The plan has it on another day")
    }

    // MARK: The hard runs

    /// Three building weeks and an easier one, as the coach plans them for a runner of 20 km a week.
    private func withHardRuns() -> SeasonOutline {
        var outline = outline()
        func tempo(_ repeats: Int) -> [SeasonOutline.HardRun] { [.init(effort: "threshold", repeats: repeats, meters: 1_000, seconds: 0)] }
        for (index, hardRuns) in [[.init(effort: "fast", repeats: 6, meters: 100, seconds: 0)], [.init(effort: "fast", repeats: 8, meters: 100, seconds: 0)], [], tempo(3), tempo(4), tempo(4), tempo(2)].enumerated() {
            outline.weeks[index].hardRuns = hardRuns
            outline.weeks[index].runs = 4
        }
        outline.weeks[6].kind = "easier"
        outline.weeks[5].hardRuns?.append(.init(effort: "fast", repeats: 6, meters: 200, seconds: 0))
        for index in 0..<7 { outline.weeks[index].hardKm = Double((outline.weeks[index].hardRuns ?? []).reduce(0) { $0 + $1.repeats * $1.meters }) / 1_000 }
        outline.blocks.append(.init(from: "2027-01-18", to: "2027-02-08", choice: outline.blocks[0].choice))
        return outline
    }

    private func laidOut(_ outline: SeasonOutline, _ sessions: [WorkoutSession] = [], runLogs: [RunLog] = [], sketch: [SketchDay] = []) -> CalendarWords {
        CalendarWords(training: TrainingCalendar(
            sessions: sessions, runLogs: runLogs, season: SeasonPlan(outline: outline, sketch: sketch), planStart: today, today: today, calendar: calendar
        ))
    }

    func testEveryWeekSaysWhichHardRunItHasAndWhereItStandsInItsCycle() {
        let words = laidOut(withHardRuns())
        let weeks = words.training.seasonWeeks
        XCTAssertEqual(words.name(of: weeks[4]), "\(weekRangeText(weeks[4].start)), building week 2 of 3")
        XCTAssertEqual(words.name(of: weeks[6]), "\(weekRangeText(weeks[6].start)), easier week")
        XCTAssertEqual(weeks.prefix(7).map { $0.outline.hardRunTexts.joined(separator: " + ") }, [
            "6 × 100 m fast", "8 × 100 m fast", "Timed 5K", "3 × 1 km tempo", "4 × 1 km tempo", "4 × 1 km tempo + 6 × 200 m fast", "2 × 1 km tempo"
        ])
        // The timed 5K is the hard run of its week.
        let km = weeks.prefix(8).map { SeasonTrack.hardRuns.amount(in: $0.outline).map(SeasonTrack.hardRuns.text) }
        XCTAssertEqual(km, [0.6, 0.8, 5, 3, 4, 5.2, 2].map { "\($0.formatted()) km" } + [nil])
        XCTAssertEqual(words.spokenText(weeks[5], .hardRuns), "\(weekRangeText(weeks[5].start)), building week 3 of 3, 4 × 1 km tempo and 6 × 200 m fast, \(5.2.formatted()) km")
        XCTAssertEqual(words.spokenText(weeks[2], .hardRuns), "\(weekRangeText(weeks[2].start)), easier week, Timed 5K on Saturday, 5 km", "Named once")
        XCTAssertEqual(weeks.prefix(4).map { SeasonTrack.hardRuns.tested(in: $0.outline) }, [0, 0, 5, 0], "Yellow, as all tests are")
        XCTAssertEqual(SeasonTrack.running.tested(in: weeks[2].outline), 0)
        XCTAssertEqual(words.seasonParts.map(\.cycleText), ["2 building weeks, 1 easier", "3 building weeks, 1 easier"])

        var sore = withHardRuns()
        (sore.weeks[4].hardRuns, sore.weeks[4].hardKm) = ([], 0)
        let without = laidOut(sore)
        XCTAssertEqual(without.spokenText(without.training.seasonWeeks[4], .hardRuns), "\(weekRangeText(weeks[4].start)), building week 2 of 3, None")
    }

    func testTheTableOfAPartNamesEveryHardRun() {
        typealias Cell = WeekColumn.Cell
        let outline = withHardRuns()
        func row(_ week: Int, of outline: SeasonOutline) -> [[Cell]] { WeekColumn.running.map { $0.cells(outline.weeks[week]) } }
        XCTAssertEqual(WeekColumn.running.map(\.title), ["km", "Runs", "Longest", "Hard run"])
        XCTAssertEqual(row(3, of: outline), [[.init(text: "16–18")], [.init(text: "4")], [.init(text: "8")], [.init(text: "3 × 1 km", note: "tempo")]])
        XCTAssertEqual(row(5, of: outline)[3], [.init(text: "4 × 1 km", note: "tempo"), .init(text: "6 × 200 m", note: "fast")])
        XCTAssertEqual(row(2, of: outline)[3], [.init(text: "5K", note: "timed")])
        XCTAssertEqual(row(2, of: self.outline()), [[.init(text: "15–17")], [], [.init(text: "8")], []], "A half year of before the coach planned them")
        XCTAssertEqual(WeekColumn.strength.map { $0.cells(outline.weeks[0]) }, [[.init(text: "100–120")], [.init(text: "20–30")], [.init(text: "4:00–4:50")]])
    }

    /// 2 × 1 km tempo, 6 km in all.
    private func tempoRun(_ day: Date, _ status: SessionStatus = .completed, kind: RunKind = .tempo, steps: Bool = true) -> WorkoutSession {
        WorkoutSession(
            scheduledDate: day, title: "Run", weekIndex: 0, focus: .mixed, status: status, summary: "", discipline: .running, runKind: kind, plannedDistanceKm: 6,
            runSteps: !steps ? [] : [
                .init(kind: "warmup", meters: 2_000), .init(kind: "work", meters: 1_000), .init(kind: "recover", meters: 300), .init(kind: "work", meters: 1_000),
                .init(kind: "cooldown", meters: 1_700)
            ]
        )
    }

    private func log(of session: WorkoutSession? = nil, on day: Date? = nil, km: Double = 6, _ laps: [(kind: String, meters: Int, seconds: Double)] = []) -> RunLog {
        let log = RunLog(
            sessionId: session?.id ?? RunLog.unattachedSessionId, completedAt: day ?? session?.scheduledDate ?? today, distanceKm: km, movingSeconds: Int(km * 385),
            garminActivityId: UUID().uuidString
        )
        log.laps = laps.map { RunLap(kind: $0.kind, meters: $0.meters, seconds: $0.seconds, averageHr: 150) }
        return log
    }

    /// Kilometres at tempo of the week from 28 December.
    private func hardKm(_ sessions: [WorkoutSession], _ logs: [RunLog]) -> Double {
        laidOut(outline(), sessions, runLogs: logs).training.seasonWeeks[0].done[.hardRuns] ?? 0
    }

    func testWithLargeTextEveryWeekIsAListThatNamesItsUnits() {
        let outline = withHardRuns()
        func lines(_ week: Int, _ columns: [WeekColumn], of outline: SeasonOutline) -> [String] { columns.compactMap { $0.line(outline.weeks[week]) } }
        XCTAssertEqual(lines(3, WeekColumn.running, of: outline), ["16–18 km", "4 runs", "Longest 8 km", "3 × 1 km tempo"])
        XCTAssertEqual(lines(5, WeekColumn.running, of: outline).last, "4 × 1 km tempo, 6 × 200 m fast")
        XCTAssertEqual(lines(2, WeekColumn.running, of: outline).last, "Timed 5K")
        XCTAssertEqual(lines(2, WeekColumn.running, of: self.outline()), ["15–17 km", "Longest 8 km"], "A half year of before the coach planned them")
        XCTAssertEqual(lines(0, WeekColumn.strength, of: outline), ["Push-ups 100–120", "Pull-ups 20–30", "Plank 4:00–4:50"])
    }

    func testAWeekKnowsWhetherThereIsStrengthInIt() {
        var week = outline().weeks[0]
        XCTAssertTrue(week.hasStrength)
        (week.pullUps, week.pushUps, week.plankSeconds) = (nil, nil, nil)
        XCTAssertFalse(week.hasStrength)
        week.events = [.init(kind: "timed_5k", date: "2027-01-02")]
        XCTAssertFalse(week.hasStrength)
        week.events.append(.init(kind: "strength_test", metrics: ["pullUps"]))
        XCTAssertTrue(week.hasStrength, "Only a test")
    }

    func testTheHardPartOfARunCountsAsTheWatchMeasuredIt() {
        let run = tempoRun(date(2026, 12, 29, hour: 7))
        XCTAssertEqual(hardKm([run], [log(of: run, [("warmup", 2_000, 800), ("work", 1_100, 360), ("cooldown", 2_900, 1_140)])]), 1.1, accuracy: 0.01)
        XCTAssertEqual(hardKm([run], [log(of: run, km: 1.8, [("warmup", 1_800, 720)])]), 0, "Stopped in the warm-up")
        XCTAssertEqual(hardKm([run], [log(of: run, km: 1.9, [("work", 2_000, 660)])]), 1.9, accuracy: 0.01, "Never more than the run itself")
        let easy = tempoRun(date(2026, 12, 29, hour: 7), kind: .easy, steps: false)
        XCTAssertEqual(hardKm([easy], [log(of: easy)]), 0, "Easy running never does")
    }

    func testAHardRunTheWatchDidNotSplitCountsAsPlanned() {
        let run = tempoRun(date(2026, 12, 29, hour: 7)), half = tempoRun(date(2026, 12, 29, hour: 7), .partial)
        XCTAssertEqual(hardKm([run], [log(of: run)]), 2, accuracy: 0.01, "Only an average")
        XCTAssertEqual(hardKm([run], [log(of: run, Array(repeating: ("run", 1_000, 385), count: 6))]), 2, accuracy: 0.01, "Run without its steps on the watch")
        XCTAssertEqual(hardKm([half], [log(of: half, km: 3)]), 1, accuracy: 0.01, "Half a session counts half, as strength does")
        let withoutSteps = tempoRun(date(2026, 12, 29, hour: 7), steps: false)
        XCTAssertEqual(hardKm([withoutSteps], [log(of: withoutSteps)]), 0, "Nobody knows")
    }

    /// The hard kilometres are a part of the kilometres, so they come from the same runs on the same days.
    func testHardKilometresAreCountedWhereTheRunItselfIs() {
        let split: [(kind: String, meters: Int, seconds: Double)] = [("warmup", 2_000, 800), ("work", 2_000, 660), ("cooldown", 2_000, 800)]
        let run = tempoRun(date(2026, 12, 27, hour: 7))
        XCTAssertEqual(hardKm([run], [log(of: run, on: date(2026, 12, 28, hour: 7), split)]), 2, accuracy: 0.01, "Planned for Sunday and run on Monday")
        XCTAssertEqual(hardKm([tempoRun(date(2026, 12, 29, hour: 7))], []), 0, "Ticked off without a run: it has no kilometres either")
        // A run that was not in the plan. The watch calls easy running "work" too.
        XCTAssertEqual(hardKm([], [log(on: date(2026, 12, 29, hour: 7), split)]), 2, accuracy: 0.01)
        XCTAssertEqual(hardKm([], [log(on: date(2026, 12, 29, hour: 7), Array(repeating: ("work", 1_000, 385), count: 6))]), 0)
        // The same run from the watch twice.
        let twice = (0..<2).map { _ in log(on: date(2026, 12, 29, hour: 7), split) }
        twice[1].garminActivityId = twice[0].garminActivityId
        XCTAssertEqual(hardKm([], twice), 2, accuracy: 0.01)
    }

    func testWhatIsDoneIsReadAloudWithItsUnit() {
        let words = laidOut(outline(), runLogs: [log(on: date(2026, 12, 29, hour: 7), km: 7.4)])
        let spoken = words.spokenText(words.training.seasonWeeks[0], .running)
        XCTAssertTrue(spoken.contains("\(runDistanceText(km: 7.4)) done"), spoken)
    }

    func testAWeekAheadSaysOnWhichDayItsHardRunProbablyIs() {
        let run = SeasonOutline.HardRun(effort: "threshold", repeats: 3, meters: 1_000, seconds: 0)
        let thursday = date(2027, 1, 21).formatted(.dateTime.weekday(.wide))
        func lines(_ sketch: [SketchDay]) -> [String]? {
            let words = laidOut(withHardRuns(), sketch: sketch)
            return words.sketch(of: words.training.weeks(ofMonth: date(2027, 1, 1))[3])?.rows.first?.lines
        }
        XCTAssertEqual(lines([]), ["4 runs, the longest about 8 km", "Hard run: 3 × 1 km tempo"])
        let days = [SketchDay(date: "2027-01-21", run: "quality", hardRun: run, strength: true), SketchDay(date: "2027-01-23", run: "long")]
        XCTAssertEqual(lines(days), ["2 runs, the longest about 8 km", "Hard run on \(thursday): 3 × 1 km tempo"])
        let words = laidOut(withHardRuns(), sketch: days)
        XCTAssertTrue(words.spokenText(words.training.day(date(2027, 1, 21))).contains("Probably 3 × 1 km tempo and strength."))
    }

    func testTheDistanceSaysWhatItIsMeasuredAgainst() {
        var outline = outline()
        XCTAssertEqual(laidOut(outline).distanceNotes, [])
        outline.usualWeekKm = .init(low: 45, high: 70)
        outline.heldBackBy = "Your calf is still sore the morning after a run."
        XCTAssertEqual(laidOut(outline).distanceNotes, ["Runners with your goal usually run 45–70 km a week.", "Your calf is still sore the morning after a run."])
    }

    func testAnExpectedResultSaysWhereTheAthleteIsNow() {
        let pushUps = ExpectedResult(title: "Push-ups", unit: "in one set", now: 30, goal: 100, expected: .init(low: 40, high: 55, note: "From your tests."))
        XCTAssertEqual(pushUps.value, "40–55")
        XCTAssertEqual(pushUps.caption, "now 30, goal 100")
        XCTAssertEqual(pushUps.source, "Push-ups: From your tests.")

        let fiveK = ExpectedResult(title: "5K", now: 1_725, goal: 1_050, expected: .init(low: 1_500, high: 1_680, note: ""), isTime: true, isEstimate: true)
        XCTAssertEqual(fiveK.value, "25:00–28:00")
        XCTAssertEqual(fiveK.caption, "now about 28:45, goal 17:30")
        XCTAssertNil(fiveK.source)

        // Nothing measured yet: no range, only what will tell.
        let open = ExpectedResult(title: "Pull-ups", now: 5, goal: 50, expected: .init(note: "The test in February will tell."))
        XCTAssertEqual(open.value, "After a test", "Where they are now is no expectation")
        XCTAssertEqual(open.caption, "now 5, goal 50")
        let guess = ExpectedResult(title: "5K", now: 1_725, goal: 1_050, expected: .init(note: "Your timed 5K will tell."), isTime: true, isEstimate: true)
        XCTAssertEqual(guess.value, "After a test")
        XCTAssertEqual(guess.caption, "now about 28:45, goal 17:30")
        let known = ExpectedResult(title: "5K", now: 1_725, goal: 1_050, expected: .init(note: ""), isTime: true, nextTest: "on 16 Jan")
        XCTAssertEqual(known.value, "Test on 16 Jan")
    }

    /// Only a test can tell, so the day of it is the answer. Of a strength test the half year only knows the week.
    func testAResultThatIsStillOpenSaysWhenItsTestIs() {
        let style = Date.FormatStyle.dateTime
        func tests(_ outline: SeasonOutline, on day: Date? = nil) -> [String?] {
            let words = CalendarWords(training: TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: day ?? today, calendar: calendar))
            return [.running, .pullUps, .plank].map { words.nextTest(of: $0) }
        }
        let february = "in \(date(2027, 2, 18).formatted(style.month(.wide)))"
        XCTAssertEqual(tests(outline()), ["on \(date(2027, 1, 16).formatted(style.day().month(.abbreviated)))", february, nil], "No test of the plank in sight")
        XCTAssertEqual(tests(outline(), on: date(2027, 1, 20))[0], "on \(date(2027, 3, 13).formatted(style.day().month(.abbreviated)))", "The next one")
        XCTAssertEqual(tests(outline(), on: date(2027, 2, 21))[1], february, "Its week is not over yet")
        XCTAssertNil(tests(outline(), on: date(2027, 2, 22))[1])

        // Once the plan has the week, its own test tells.
        func pullUps(_ status: SessionStatus?) -> String? {
            let sessions = status.map { [WorkoutSession(scheduledDate: date(2027, 2, 16, hour: 7), title: "Test", weekIndex: 0, focus: .mixed, status: $0, summary: "")] } ?? []
            let tests = sessions.map {
                SetPrescription(
                    sessionId: $0.id, blockId: UUID(), orderIndex: 0, exercise: .pullUp, sets: 1, targetReps: 8, restSeconds: 0, intensity: "",
                    plannedEffort: PlannedEffort(label: .maxOutput, targetRPE: 10, targetRIR: 0, stimulus: .test, reason: "")
                )
            }
            return CalendarWords(training: TrainingCalendar(
                sessions: sessions, prescriptions: tests, season: SeasonPlan(outline: outline(), sketch: []), planStart: date(2027, 2, 17), today: date(2027, 2, 17), calendar: calendar
            )).nextTest(of: .pullUps)
        }
        XCTAssertEqual([pullUps(.planned), pullUps(nil)], [february, february])
        XCTAssertEqual([pullUps(.completed), pullUps(.missed)], [nil, nil], "It is behind them")

        let race = RaceGoal(name: "5K", raceDate: date(2028, 12, 23), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_725, calendar: calendar)
        func values() -> [String] {
            let words = CalendarWords(training: make(race: race))
            return ExpectedResult.all(outline().expectations, profile: makeProfile(), now: StrengthNumbers(pullUps: 5, pushUps: 34, plankSeconds: 60), race: race, nextTest: words.nextTest).map(\.value)
        }
        XCTAssertEqual(values(), ["Test on \(date(2027, 1, 16).formatted(style.day().month(.abbreviated)))", "Test \(february)", "Test \(february)", "After a test"])
        race.distanceKm = 50
        XCTAssertEqual(values()[0], "After a test", "A timed 5K says little about a long race")
    }

    func testAnExpectedResultStartsAtWhatTheAthleteCanDoNow() {
        let race = RaceGoal(name: "5K", raceDate: date(2028, 12, 23), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_725, calendar: calendar)
        func results(_ race: RaceGoal?) -> [ExpectedResult] {
            ExpectedResult.all(outline().expectations, profile: makeProfile(), now: StrengthNumbers(pullUps: 5, pushUps: 34, plankSeconds: 60), race: race)
        }
        XCTAssertEqual(results(race).map(\.title), ["5K", "Push-ups", "Pull-ups", "Plank"])
        XCTAssertEqual(results(race).map(\.unit), ["", "in one set", "in one set", "in one hold"], "The bars count a whole week")
        XCTAssertEqual(results(race).map(\.now), [1_725, 34, 5, 60])
        XCTAssertTrue(results(race)[0].isEstimate)
        // Without a time to beat there is nothing to expect of the race.
        race.currentSeconds = 0
        XCTAssertEqual(results(race).count, 3)
        XCTAssertEqual(results(nil).count, 3)
    }

    /// A part that is closed has one line for its running: the kilometres of its building weeks, and its hard runs from the first to the last.
    func testAClosedPartSaysHowFarAndHowHard() {
        XCTAssertEqual(laidOut(withHardRuns()).seasonParts.map(\.runningText), [
            "Up to 20 km a week, 6 to 8 × 100 m fast", "Up to 22 km a week, 3 to 4 × 1 km tempo and 6 × 200 m fast"
        ])
        func text(_ change: (inout SeasonOutline) -> Void) -> String? {
            var outline = withHardRuns()
            change(&outline)
            return laidOut(outline).seasonParts[1].runningText
        }
        func tempo(_ repeats: Int, seconds: Int) -> [SeasonOutline.HardRun] { [.init(effort: "threshold", repeats: repeats, meters: 0, seconds: seconds)] }
        XCTAssertEqual(text { for (week, minutes) in [(3, 5), (4, 6), (5, 7)] { $0.weeks[week].hardRuns = tempo(3, seconds: minutes * 60) } }, "Up to 22 km a week, 3 × 5 min to 3 × 7 min tempo")
        XCTAssertEqual(text { for week in 3...5 { $0.weeks[week].hardRuns = tempo(1, seconds: 1_500) } }, "Up to 22 km a week, 25 min tempo")
        XCTAssertEqual(text { $0.weeks[3].hardRuns = [.init(effort: "fast", repeats: 8, meters: 100, seconds: 0)] }, "Up to 22 km a week, 4 × 1 km tempo and 8 × 100 m to 6 × 200 m fast")
        XCTAssertEqual(text { for week in 3...6 { $0.weeks[week].hardRuns = nil } }, "Up to 22 km a week", "Around a race nobody knows them yet")
        XCTAssertNil(text { for week in 3...6 { ($0.weeks[week].hardRuns, $0.weeks[week].km) = (nil, nil) } })

        func run(_ repeats: Int, _ meters: Int) -> SeasonOutline.HardRun { .init(effort: "threshold", repeats: repeats, meters: meters, seconds: 0) }
        XCTAssertEqual(text { $0.weeks[3].hardRuns = [run(3, 1_000)]; $0.weeks[5].hardRuns = [run(1, 1_000)] }, "Up to 22 km a week, 3 × 1 km to 1 km tempo")
        XCTAssertEqual(
            text { $0.weeks[3].hardRuns = [run(2, 2_000), run(3, 1_000)]; $0.weeks[5].hardRuns = [run(3, 2_000), run(5, 1_000)] },
            "Up to 22 km a week, 2 to 3 × 2 km tempo and 3 to 5 × 1 km tempo", "Each with its own"
        )
    }

    func testAPartOfTheHalfYearSaysWhatComesFirst() {
        var outline = outline()
        for (index, kind) in [(3, "taper"), (4, "race"), (5, "after_race")] { outline.weeks[index].kind = kind }
        outline.blocks += [.init(from: "2027-01-18", to: "2027-01-25", choice: nil), .init(from: "2027-02-01", to: "2027-02-01", choice: nil)]
        func parts(on day: Date) -> [SeasonPart] {
            CalendarWords(training: TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: day, calendar: calendar)).seasonParts
        }
        XCTAssertEqual(parts(on: today).map(\.title), ["Base, pull-ups first", "Up to the race", "After the race"])
        XCTAssertEqual(parts(on: today).map(\.weeks.count), [3, 2, 1])
        XCTAssertEqual(parts(on: today).map(\.state), [.current, .planned, .planned])
        XCTAssertEqual(parts(on: date(2027, 1, 20)).map(\.state), [.done, .current, .planned])
        outline.weeks[0].focus = "speed"
        outline.blocks[0].choice?.leads = "running_speed"
        XCTAssertEqual(parts(on: today)[0].title, "Speed", "Only what is not usual comes with a name")
        // Words of a later version of the coach.
        outline.weeks[0].focus = "altitude"
        XCTAssertEqual(parts(on: today)[0].title, "Running first")
        outline.blocks[0].choice?.leads = "swimming"
        XCTAssertEqual(parts(on: today)[0].title, "Running and strength")
    }

    func testAWeekTheCoachHasYetToPlanIsASketch() {
        let sketched = [
            sketch("2027-01-11", strength: true), sketch("2027-01-12", run: "easy"), sketch("2027-01-13", strength: true), sketch("2027-01-14", run: "easy"),
            sketch("2027-01-16", run: "timed_5k"), sketch("2027-01-19", run: "quality", strength: true), sketch("2027-01-23", run: "long")
        ]
        let words = CalendarWords(training: make(sketch: sketched))
        let weeks = words.training.weeks(ofMonth: date(2027, 1, 1))
        XCTAssertEqual(words.sketch(of: weeks[2]), WeekSketch(detail: "easier week, sketch", rows: [
            .init(icon: .run, title: "15–17 km", lines: ["3 runs"]),
            .init(icon: .flag, title: "Timed 5K", lines: ["\(longDayText(date(2027, 1, 16))), in place of the long run"]),
            .init(icon: .strength, title: "100–120 push-ups, 20–30 pull-ups", lines: ["Plank 4:00–4:50 in all"])
        ], note: "The days can still change. You'll see each workout 6 days before it starts."))
        // A normal week says what the coach wants with it. Behind the sketch nobody counts the runs yet.
        XCTAssertEqual(words.sketch(of: words.training.weeks(ofMonth: date(2027, 1, 1))[1])?.rows, [
            .init(icon: .run, title: "18–20 km", lines: ["Longest run about 8 km"], note: "Easy distance."),
            .init(icon: .strength, title: "100–120 push-ups, 20–30 pull-ups", lines: ["Plank 4:00–4:50 in all"], note: "Full rests.")
        ])
        XCTAssertEqual(words.sketch(of: weeks[3])?.rows.first?.lines, ["2 runs, the longest about 8 km"])
        let february = words.training.weeks(ofMonth: date(2027, 2, 1))
        XCTAssertEqual(words.sketch(of: february[2])?.rows.map(\.icon), [.run, .flag, .strength])
        XCTAssertEqual(words.sketch(of: february[2])?.rows[1], .init(icon: .flag, title: "Test of pull-ups and push-ups", lines: ["On a day you are fresh"]))
        XCTAssertEqual(words.sketch(of: february[2])?.detail, "")
        XCTAssertEqual(words.sketch(of: february[2])?.note, "You'll see each workout 6 days before it starts.", "There are no days yet")
        XCTAssertNil(words.sketch(of: words.training.weeks(ofMonth: date(2027, 9, 1))[1]))

        XCTAssertEqual(
            words.spokenText(words.training.day(date(2027, 1, 19))).components(separatedBy: ". ").dropFirst().joined(separator: ". "),
            "Probably a faster run and strength. Not planned yet. The coach plans 6 days ahead."
        )
        XCTAssertTrue(words.spokenText(words.training.day(date(2027, 1, 16))).contains("Probably the timed 5K."))
    }

    func testARaceInAWeekAheadSaysItsDayWhenThatIsKnown() {
        var outline = outline()
        outline.weeks[3].events = [.init(kind: "race", date: "2027-01-24", name: "City 10K")]
        func flag() -> WeekSketch.Row? {
            let training = TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), planStart: today, today: today, calendar: calendar)
            return CalendarWords(training: training).sketch(of: training.weeks(ofMonth: date(2027, 1, 1))[3])?.rows.first { $0.icon == .flag }
        }
        XCTAssertEqual(flag(), .init(icon: .flag, title: "City 10K", lines: [longDayText(date(2027, 1, 24))]))
        outline.weeks[3].events = [.init(kind: "race")]
        XCTAssertEqual(flag(), .init(icon: .flag, title: "Race", lines: []))
    }

    /// Monday 4 and Tuesday 5 January are planned: only the rest of that week is a sketch.
    func testAWeekIsASketchFromItsFirstDayWithoutAPlan() {
        let planned = [date(2027, 1, 4, hour: 7), date(2027, 1, 5, hour: 7)].map { WorkoutSession(scheduledDate: $0, title: "Core", weekIndex: 0, focus: .core, summary: "") }
        let training = make(planned, sketch: [sketch("2027-01-06", strength: true), sketch("2027-01-07", run: "easy")])
        let words = CalendarWords(training: training)
        XCTAssertEqual(
            words.sketch(of: training.weeks(ofMonth: date(2027, 1, 1))[1])?.detail, "sketch from \(date(2027, 1, 6).formatted(.dateTime.weekday(.wide)))"
        )
    }

    /// An empty day is a rest day, so a row without its days has to say so.
    func testAWeekBehindTheSketchHasNoDaysYet() {
        let training = make(sketch: [sketch("2027-01-12", run: "easy"), sketch("2027-01-19", run: "easy")])
        XCTAssertEqual(training.weeks(ofMonth: date(2027, 1, 1)).map(training.isWithoutDays), [false, false, false, false, true, true])
        let march = training.weeks(ofMonth: date(2027, 3, 1))
        XCTAssertEqual(march.map(training.isWithoutDays), [true, true, false, false, false, false], "Also with the day of a timed 5K; the half year ends on 14 March")
        let without = make(season: false)
        XCTAssertFalse(without.weeks(ofMonth: date(2027, 2, 1)).contains(where: without.isWithoutDays), "No half year, nothing to come later")
    }

    func testAChangedHalfYearSaysSoForTwoWeeks() {
        var outline = outline()
        outline.whatChanged = "Your timed 5K was faster, so the running goes up a little."
        func change(on day: Date) -> String? {
            CalendarWords(training: TrainingCalendar(sessions: [], season: SeasonPlan(outline: outline, sketch: []), today: day, calendar: calendar)).seasonChange
        }
        XCTAssertEqual(change(on: today), outline.whatChanged)
        XCTAssertEqual(change(on: date(2027, 1, 12)), outline.whatChanged)
        XCTAssertNil(change(on: date(2027, 1, 13)))
        outline.whatChanged = ""
        XCTAssertNil(change(on: today))
    }

    /// What the previews and the pictures show has to be a half year the coach could write.
    func testTheSampleHalfYearHasNoHardRunBeforeATimedFiveK() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let profile = makeProfile()
        container.mainContext.insert(profile)
        container.mainContext.insert(RaceGoal(name: "5K", raceDate: date(2028, 12, 23), distanceKm: 5, goalSeconds: 1_050, calendar: calendar))
        try seedHalfYear(in: container.mainContext, now: today, calendar: calendar)
        let season = try XCTUnwrap(profile.season)
        XCTAssertEqual(season.sketch.filter { $0.run == "quality" }.map { $0.hardRun == nil }, Array(repeating: false, count: 4))
        XCTAssertEqual(season.sketch.filter { ("2027-01-11"..."2027-01-17").contains($0.date) }.compactMap(\.run), ["easy", "easy", "timed_5k", "easy"])
    }

    // MARK: Fixtures

    private func make(
        _ sessions: [WorkoutSession] = [], race: RaceGoal? = nil, season: Bool = true, sketch: [SketchDay] = []
    ) -> TrainingCalendar {
        TrainingCalendar(
            sessions: sessions, race: race, season: season ? SeasonPlan(outline: outline(), sketch: sketch) : nil, planStart: today,
            today: today.addingTimeInterval(9 * 3_600), calendar: calendar
        )
    }

    /// Eleven weeks from Monday 28 December: 1-4 with 18, 20, 17 (easier, a
    /// timed 5K) and 18 km at most, then 22, and a timed 5K on 13 March.
    private func outline() -> SeasonOutline {
        let mondays = ["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22", "2027-03-01", "2027-03-08"]
        let most: [Double] = [18, 20, 17, 18, 22, 22, 22, 22, 22, 22, 17]
        let easier: Set = [2, 10]
        return SeasonOutline(
            writtenOn: "2026-12-30", basis: .init(planStartedOn: "2026-12-24"), summary: "", whatChanged: "", later: "", assumptions: [],
            expectations: .init(raceSeconds: .init(note: ""), pullUps: .init(note: ""), pushUps: .init(note: ""), plankSeconds: .init(note: "")),
            weeks: mondays.enumerated().map { index, monday in
                SeasonOutline.Week(
                    monday: monday, kind: easier.contains(index) ? "easier" : "loading", focus: "aerobic_base",
                    events: index == 2 ? [.init(kind: "timed_5k", date: "2027-01-16")] : index == 10 ? [.init(kind: "timed_5k", date: "2027-03-13")]
                        : index == 7 ? [.init(kind: "strength_test", metrics: ["pullUps", "pushUps"])] : [],
                    km: .init(low: most[index] - 2, high: most[index]), longestRunKm: 8,
                    pullUps: .init(low: 20, high: 30), pushUps: .init(low: 100, high: 120), plankSeconds: .init(low: 240, high: 290)
                )
            },
            blocks: [SeasonOutline.Block(from: "2026-12-28", to: "2027-01-11", choice: .init(
                leads: "pull_ups", runningPurpose: "Easy distance.", strengthPurpose: "Full rests.", readyWhen: "Three runs feel normal.",
                strengthFocus: .init(pullUps: "strength", pushUps: "volume", plankSeconds: "long_sets")
            ))]
        )
    }

    private func sketch(_ date: String, run: String? = nil, strength: Bool? = nil) -> SketchDay {
        SketchDay(date: date, run: run, strength: strength)
    }

    private func makeProfile() -> UserProfile {
        let profile = UserProfile(targetDate: date(2028, 12, 24), weeklySessions: 4, equipment: [.pullUpBar], baselinePullUps: 5, baselinePushUps: 30, baselinePlankSeconds: 60)
        profile.planBlockStartedAt = date(2026, 12, 24, hour: 15)
        return profile
    }

    private func date(_ year: Int, _ month: Int, _ day: Int, hour: Int = 0) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }

    private static func generatedPlan(season: String) -> String {
        """
        {"planRevisionId": "rev", "generatedAt": "2026-12-30T01:30:00Z", "localDate": "2026-12-30", "weekStart": "2026-12-29T23:00:00Z",
         \(season)"source": "nightly", "summary": "A week."}
        """
    }

    /// As the proxy writes it (season-outline.ts and season-sketch.ts), with a few of its weeks.
    private static let season = """
    "seasonOutline": {
      "version": 1, "writtenOn": "2026-12-30", "reviewedOn": "2026-12-28",
      "basis": {
        "timeZone": "Europe/Amsterdam", "planStartedOn": "2026-12-24", "goals": {"pullUps": 50, "pushUps": 100, "plankSeconds": 300},
        "race": {"day": "2028-12-24", "distanceKm": 5, "elevationGainM": 0, "goalSeconds": 1050},
        "days": {"running": ["tuesday"], "strength": ["monday"], "longRun": "saturday", "bar": true},
        "fiveK": {"seconds": 1725, "measuredOn": null}, "best": {"pullUps": 5, "pushUps": 30, "plankSeconds": 60}
      },
      "summary": "Easy distance first.", "whatChanged": "", "later": "From your last timed 5K.", "assumptions": ["Your days stay the same."],
      "expectations": {
        "raceSeconds": {"low": null, "high": null, "note": "Your first timed 5K will tell."}, "pullUps": {"low": 8, "high": 12, "note": "From your last tests."},
        "pushUps": {"low": 40, "high": 55, "note": "From your last tests."}, "plankSeconds": {"low": null, "high": null, "note": "A test will tell."}
      },
      "weeks": [
        {"monday": "2026-12-28", "kind": "loading", "focus": "aerobic_base", "events": [], "km": {"low": 16, "high": 18}, "longestRunKm": 7.5,
         "pullUps": {"low": 24, "high": 30}, "pushUps": {"low": 145, "high": 175}, "plankSeconds": {"low": 240, "high": 290}},
        {"monday": "2027-01-11", "kind": "easier", "focus": "aerobic_base", "events": [{"kind": "timed_5k", "date": "2027-01-16"}], "km": {"low": 14, "high": 17},
         "longestRunKm": null, "pullUps": {"low": 17, "high": 19}, "pushUps": {"low": 100, "high": 115}, "plankSeconds": null},
        {"monday": "2027-02-15", "kind": "loading", "focus": "speed", "events": [{"kind": "strength_test", "metrics": ["pullUps", "pushUps"]}], "km": null,
         "longestRunKm": null, "pullUps": null, "pushUps": null, "plankSeconds": null}
      ],
      "blocks": [
        {"from": "2026-12-28", "to": "2027-01-11", "focus": ["aerobic_base"],
         "amounts": {"weekKm": 18, "longestRunKm": 8, "pullUps": 29, "pushUps": 170, "plankSeconds": 290},
         "choice": {"leads": "running_distance", "runningPurpose": "Easy distance.", "strengthPurpose": "Full rests.", "readyWhen": "Three runs feel normal.",
                    "strengthFocus": {"pullUps": "strength", "pushUps": "volume", "plankSeconds": "hold"}}},
        {"from": "2027-02-15", "to": "2027-02-15", "focus": ["speed"], "amounts": null, "choice": null}
      ]
    },
    "sketch": [{"date": "2027-01-06", "strength": true}, {"date": "2027-01-07", "run": "quality"}, {"date": "2027-01-16", "run": "timed_5k"}],
    """
}
