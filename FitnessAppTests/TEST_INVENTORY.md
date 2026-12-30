# lockin Test Inventory

This file is the durable human-readable test list for the lockin app. It records the automated tests currently in the project, the broader screen/scenario coverage already exercised, and additional tests that should be added as the app grows.

## Current Automated Unit Tests

### Training Engine

- `testGeneratesExactWeeklySessionsFromPreferences`
  - Verifies the local training engine generates the configured number of weekly sessions.
  - Confirms generated sessions contain workout blocks.
  - Confirms pull-up work is included when a pull-up bar is available.

- `testPainSignalTriggersDeloadScoring`
  - Verifies a completed session with pain triggers a deload outcome.
  - Confirms deload credit does not create penalty points.

- `testMissedSessionCreatesScorePenaltyWithoutExtraLoad`
  - Verifies a missed session creates a negative consistency outcome.
  - Confirms missed sessions create penalty points.
  - Confirms missed sessions do not trigger unsafe extra training load.

- `testMissedSessionResetsConsistencyStreakImmediately`
  - Confirms missed sessions reset the consistency streak immediately.

- `testTodayOnlyTreatsCurrentDaySessionsAsDue`
  - Confirms Today treats only current-day planned sessions as due.
  - Confirms overdue sessions go to the missed sweep and future sessions stay scheduled.

- `testCompletedRunLogInputScoresPositiveConsistencyAndStreak`
  - Verifies a completed run log scores positive consistency and a +1 streak without any max-test fields.

- `testVeryWeakRunFeelTriggersDeloadScoring`
  - Verifies a very weak run feel (high fatigue) triggers deload scoring while still counting the completion.

- `testHowFeltMapsToExactFatigueLevels`
  - Confirms the 1-5 "how it felt" scale maps to the exact engine fatigue levels (10/8/5/2/0).

- `testRunDistanceTextIsLocaleAwareAndStripsTrailingZero`
  - Verifies run distance formatting follows the locale decimal separator and drops trailing zeros.

- `testRunPaceTextFormatsSecondsPerKilometre`
  - Verifies pace formatting renders seconds per kilometre as `m:ss /km`.

- `testRunTargetTextPrefersPaceThenHeartRateThenZone`
  - Verifies the run target line prefers pace range, then heart-rate range, then zone, then the run kind.

- `testRunTargetTextIgnoresEmptyRanges`
  - Confirms zero/empty target ranges fall through to the next target source.

- `testDuePlannedSessionsReturnsAllOfTodaySortedRunsFirst`
  - Verifies all of today's planned sessions are due, sorted runs before strength.
  - Confirms overdue and future sessions are excluded from due.

### Coach Validation

- `testProxyUnavailableErrorExplainsHostedProxyChecks`
  - Verifies hosted proxy connection errors explain the Coolify/DNS checks.
  - Confirms the message points to `https://lockin.elevenfactor.com`.

- `testMissingAPIKeyErrorExplainsProxyEnvironment`
  - Verifies the app explains the missing proxy `OPENAI_API_KEY` state.
  - Confirms the Coolify environment variable instruction is visible in the error message.

- `testCoachClientDefaultsToHostedProxy`
  - Verifies the default endpoint is `https://lockin.elevenfactor.com/generate-week-plan`.

- `testCoachClientNormalizesBareHostedProxyHost`
  - Verifies entering `lockin.elevenfactor.com` still calls `/generate-week-plan`.

- `testCoachClientRejectsNonHostedProxyHosts`
  - Verifies loopback, plain-HTTP, and other non-hosted proxy hosts are rejected instead of normalized.

- `testCoachPlanRequestEncodesSelectedModel`
  - Verifies the app sends the selected AI model ID and training days in coach-generation requests.

- `testCoachModelCatalogFallsBackForEmptySelection`
  - Verifies empty model settings fall back to the app default model ID.

- `testAcceptsAIPlanWithoutLocalMovementBalancePolicy`
  - Verifies local validation no longer enforces movement-balance policy.
  - Confirms coaching policy remains skill-owned.

- `testRejectsAIPlanWithInvalidTechnicalShape`
  - Verifies malformed schedules, logging fields, and exercise values are rejected.

- `testRejectsStaticPlanAfterHardRatedSessionsThatDidMoreThanPlanned`
  - Hard ratings (RPE 9, two above plan) on sessions where the athlete did clearly more than planned (38 push-ups against 10) do not hold progression back: a flat repeated prescription is still rejected.

- `testAcceptsStaticPlanAfterHardRatedSessionsOnThePlannedWork`
  - Ratings two above plan on exactly the planned work still hold progression back.

- `testCoachRaceCountdownSaysHowLongAgoAPastRaceWas`
  - The Coach screen's race countdown says "Raced 14 days ago" (or "1 day ago") once the race has passed, "Race day" on race day, and weeks before it.

- `testCoachRaceRowIsTitledRaceOnceTheRaceHasPassed`
  - The Coach screen's countdown row is titled "Race" after the race and "Weeks to race" until race day.

- `testCoachRaceLensSaysHowLongAgoAPastRaceWas`
  - The coach read's race lens reads "Raced 14 days ago: Trail 54K" after the race and "Race day: Trail 54K" on race day, never "Race week".

- `testRaceSignSaysHowLongAgoInTheEyebrowOnceTheRaceHasPassed`
  - Settings' race sign (Today hides past races) says "Raced 14 days ago" in its eyebrow once the race has passed and leaves the fixed-size countdown slot empty, instead of "Today".

- `testRaceSignCountsDownUntilRaceDay`
  - Before the race the sign's eyebrow names race day and the countdown reads "Today" on race day, then days in the last two weeks and weeks before.

- `testDidMoreThanPlannedNeedsAClearMarginAndNoShortfall`
  - "Did more than planned" needs one logged goal metric at least 2 reps (5 s on a plank) or 10% above the session's highest non-test target of that exercise (light work included), and no metric below it; same rule as the proxy.

- `testRejectsAIPlanForToday`
  - Verifies AI generation cannot create a refreshed session for today.

- `testRejectsAIPlanOutsideSelectedTrainingDays`
  - Verifies AI generation honors selected future training days.

- `testAcceptedAIPlanConvertsToVisibleWeeklyPlan`
  - Verifies a balanced AI plan is accepted.
  - Confirms AI `dayOffset` values become visible scheduled workout dates.
  - Confirms AI-generated sessions are visibly labeled in summaries.

- `testMakeCoachRequestWithRaceGoalFillsRunningRequest`
  - Verifies a saved race goal fills the running request (race date, distance, elevation, running days, long-run day, recent runs).

- `testMakeCoachRequestWithoutRaceGoalLeavesRunningNil`
  - Confirms the running request stays nil without a race goal, so the legacy strength-only route is used.

- `testMakeCoachRequestCapsRecentRunsToMostRecentTwenty`
  - Verifies recent runs sent to the coach are capped to the most recent twenty.

- `testMakeCoachRequestOmitsLongRunDayOffsetOutsidePlannableRange`
  - Confirms a long-run day that cannot land in the plannable window is omitted instead of sent stale.

- `testMakeCoachRequestWithEmptyRunningDaysStaysUnconstrained`
  - Confirms an empty running-day selection sends no day constraint.

- `testMakeCoachRequestOmitsLongRunDayOutsideRunningDays`
  - Confirms a long-run day outside the selected running days is omitted.

- `testMakeCoachRequestMapsRunFeelScoreToCoachSummaries`
  - Verifies run feel scores map to the coach-facing log summaries.

- `testRunningWeekValidatorRejectsInvalidTechnicalShape`
  - Verifies malformed running weeks (bad offsets, distances, targets) are rejected client-side.

- `testRunningWeekValidatorRejectsRunsOutsideSelectedDays`
  - Verifies runs scheduled outside the selected running days are rejected.

- `testRunningWeekValidatorAcceptsValidWeekOnAllowedOffsets`
  - Confirms a valid running week on allowed day offsets is accepted.

- `testRunningWeekValidatorAcceptsValidWeekWithoutSelectedDays`
  - Confirms validation passes without a running-day constraint.

- `testCombinedWeekResponseDecodesProxyShape`
  - Verifies the `POST /generate-week` combined running + strength response decodes.

- `testCoachChatResponseDecodesFractionalSecondDatesAndTheQuickAnswerFlag`
  - Verifies a `POST /coach-chat` answer decodes with a `toISOString()` date (`.123Z`, which plain `.iso8601` rejects on iOS 17) and without fractional seconds.
  - Confirms `usedModel` and the follow-up prompts decode.

- `testGarminStatusResponseDecodesProxyShape`
  - Verifies `GET /garmin/status` decodes into `GarminStatusResponse`.

- `testGarminSnapshotResponseDecodesProxyShape`
  - Verifies `GET /garmin/snapshot` decodes status, wellness days, and activities.

- `testGarminSnapshotResponseDecodesTruncatedWellness`
  - Confirms a throttling-truncated wellness list still decodes; missing days stay missing.

- `testGarminActivityDecodesTheRatingAndLaps`
  - Verifies a run decodes with Garmin's effort, feel and laps, and that all three stay unknown when the keys are missing.

- `testMakeCoachRequestSendsTheLapsOfAStructuredRunAndOnlyRealRatings`
  - Verifies the coach request carries the laps of a structured run, and never an effort or feel the athlete did not give.

- `testMakeCoachRequestSendsLapsOnlyForRunsWithRepetitions`
  - Verifies each run is judged by the planned run it was matched to, also with several runs on one day: an easy run with strides sends no laps, repetitions go with their planned target, a workout outside the plan has none.

- `testNewTrainingIsSentAfterTheRequestThatIsStillRunning`, `testNewTrainingIsNotSentForAProfileThatIsGone`, `testNewTrainingThatDidNotArriveIsSentAgainAtTheNextOpen`
  - Verify new Garmin training reaches the coach server after a request that is still running, not when the athlete erased everything meanwhile, and again at the next app open when the server did not answer. `CoachServerStub` stands in for the server.

- `testAPlanFromBeforeTheNewPlanDoesNotComeBack`, `testAPlanThatWasOnItsWayForThePlanBeforeIsLeftOut`
  - When "Start a new plan" did not reach the server, neither the plan it still has nor the one it makes that night for the plan before is taken in, and the same goes for an answer that was on its way; a plan with the id of this plan block is.

- `testThePlanOnTheServerWaitsForAChangeItDoesNotKnow`
  - While other training days or a new plan still have to reach the server, the plan it has stays there, also one without an id; the change is still asked for.

- `testAPlanThatDoesNotFitLeavesTheHalfYearAlone`
  - A skipped plan does not bring its half year either, the first time or later. Once its days are free again it comes in as a whole.

- `testGarminPushWorkoutsBuildsSidecarPayloadFromPlannedRunningSessions`
  - Verifies planned running sessions convert to the sidecar push payload (title, date, kind, distance, duration, target, notes).

- `testGarminPushWorkoutsKeepsUnsetTargetEmptyForSidecar`
  - Confirms runs without a target send an empty target instead of fabricated bounds.

- `testGarminPushRequestEncodesSidecarContract`
  - Verifies the push request JSON matches the sidecar contract exactly.

- `testGarminPushResponseDecodesProxyShape`
  - Verifies the `{results, error?}` push response decodes.

- `testApplyGarminPushResultsStampsOnlyScheduledMatches`
  - Confirms only scheduled push results stamp `garminWorkoutId`/push date onto their sessions.

- `testGarminDeleteResponseDecodesProxyShape`
  - Verifies the `{results, error?}` delete response decodes.

- `testAPlanWithoutRunsIsSentToTheWatchToo`
  - A new plan without runs still goes to the proxy, which may know of workouts the app never got an id for.

### Persistence, Reset, and Journey State

- `testWipeAllDataDeletesEveryModel`
  - Verifies reset deletes profile, sessions, blocks, prescriptions, logs, rank, coach plans, and coach decisions.

- `testCoachChatHistoryPrunesToTheNewestMessages`
  - Verifies on-device coach chat history is pruned to the newest 200 messages.

- `testClearingTheCoachChatKeepsTrainingData`
  - Verifies Clear conversation deletes every chat message and nothing else.

- `testCoachChatMessageKeepsFollowUpsAndQuickAnswerFlag`
  - Verifies a coach answer stores its follow-up questions and whether it was a quick (template) answer.

- `testRetryingAFailedQuestionResendsTheSameBubble`
  - Verifies a failed question is retried as the same bubble at the end of the chat, its error reply is removed, and failed pairs stay out of the turns sent to the proxy.

- `testPersistAIPlanReplacesOnlyFuturePlannedSessions`
  - Verifies AI week persistence replaces only future planned sessions.
  - Confirms completed history survives replacement.
  - Confirms old prescriptions/blocks for replaced planned sessions are deleted.

- `testDeleteNonAIPlannedSessionsKeepsAIAndHistory`
  - Verifies legacy rules-generated planned sessions are removed.
  - Confirms AI planned sessions and completed history survive cleanup.
  - Confirms blocks and prescriptions for removed planned sessions are deleted.

- `testOverduePlannedSessionsAreAutomaticallyMarkedMissed`
  - Verifies the missed sweep marks overdue planned strength sessions missed with the rank penalty.

- `testOverduePlannedRunningSessionIsMarkedMissedWithSameRankPenalty`
  - Verifies a running session past the grace day is missed with the same streak/penalty/consistency impact as strength.

- `testUnloggedRunningSessionGetsOneGraceDayBeforeMissed`
  - Confirms an unlogged run keeps one grace day for the overnight Garmin sync.
  - Confirms strength sessions are still missed at the start of the next day.

- `testRunningSessionWithRunLogIsNeverAutoMissed`
  - Confirms any Garmin run log — including legacy pending rows — shields the session from the missed sweep.

- `testLegacyManualRunLogDoesNotBlockGarminSourceOfTruth`
  - Confirms legacy manual run rows do not satisfy completion, and do not block a later Garmin activity from completing the planned run.

- `testGarminCompletionOnMissedSessionRefundsMissAndScoresNormally`
  - Walks the Monday-run-synced-on-Wednesday trace: sweep misses the run, a late Garmin sync completes it and refunds.
  - Verifies the miss penalty/consistency refund is exact, completion scores normally, and no app-side confirmation is needed.

- `testGarminCompletionOnPlannedSessionScoresImmediately`
  - Verifies Garmin completion completes the session, scores immediately, and clears any legacy pending flag.

- `testGarminCompletionOnShortPlannedRunMarksPartial`
  - Verifies a meaningful Garmin run below 80% of planned distance marks the session partial, grants partial credit, and does not add a full streak.

- `testWipeAllDataDeletesRunningModels`
  - Verifies reset also deletes race goals, run logs, and wellness snapshots.

- `testDefaultWorkoutSessionDisciplineIsStrength`
  - Confirms sessions default to the strength discipline.

- `testUnknownDisciplineRawFallsBackToStrength`
  - Confirms unknown persisted discipline values fall back to strength instead of crashing.

- `testRunningSessionRoundTripsRunFields`
  - Verifies run kind, distance, elevation, duration, targets, and zone survive persistence round trips.

- `testPersistRunningWeekCreatesRunningSessions`
  - Verifies a generated running week persists as planned running sessions.

- `testPersistRunningWeekReplacesOnlyFuturePlannedRunningSessions`
  - Verifies running-week persistence replaces only future planned runs and keeps run history.

- `testPersistStrengthPlanKeepsPlannedRunningSessions`
  - Confirms persisting a strength week does not touch planned runs.

- `testPersistStrengthPlanKeepsPlannedSessionScheduledToday`
  - Confirms strength replacement leaves today's planned session in place.

- `testPersistRunningWeekKeepsPlannedRunningSessionScheduledToday`
  - Confirms running replacement leaves today's planned run in place.

- `testPersistRunningWeekReturnsGarminWorkoutIdsOfDeletedPushedRuns`
  - Verifies replacing pushed runs returns their Garmin workout ids so the caller can delete them from the watch.

- `testPersistRunningWeekWithoutReplacementReturnsNoStaleIds`
  - Confirms persistence without replacement returns no stale Garmin ids.

- `testDeleteNonAIPlannedSessionsKeepsAIRunningSessions`
  - Confirms legacy cleanup keeps AI planned running sessions.

- `testRunningDaysEmptySetRoundTripsThroughPersistence`
  - Verifies an empty running-day selection survives persistence.

- `testRunningDaysCanonicalizeToAllCasesOrder`
  - Verifies running days persist in canonical weekday order.

- `testLongRunDayNilRoundTripsThroughPersistence`
  - Verifies an unset long-run day stays nil through persistence.

- `testIngestWellnessUpsertsOneSnapshotPerCalendarDay`
  - Verifies Garmin wellness ingest upserts exactly one snapshot per calendar day.

- `testMatchGarminActivitiesCompletesSameDayPlannedRun`
  - Verifies a synced Garmin activity completes the same-day planned run without app-side confirmation.

- `testMatchGarminActivitiesMarksSameDayShortRunPartial`
  - Verifies a 5 km Garmin run against a 12 km planned session attaches to the plan as partial, not done or missed.

- `testMatchGarminActivitiesLeavesTinyRunStandalone`
  - Verifies a very small Garmin activity does not satisfy the planned run and imports as standalone history.

- `testMatchGarminActivitiesReplacesPreviewMatchWithRealPartialRun`
  - Verifies real Garmin data can replace preview/demo run data on the same planned session.

- `testMatchGarminActivitiesMatchesMissedRunningSessionOnSameDay`
  - Confirms a late-synced activity still matches a session the sweep already marked missed.

- `testMatchGarminActivitiesSkipsAlreadyIngestedActivityIds`
  - Confirms already-ingested Garmin activity ids are not ingested twice.

- `testMatchGarminActivitiesMatchesClosestPlannedDistance`
  - Verifies an activity matches the same-day run with the closest planned distance.

- `testUnmatchedGarminActivityImportsAsStandaloneConfirmedRun`
  - Confirms activities without a same-day planned run import as standalone Garmin history.

- `testMatchGarminActivitiesClaimsEachSessionOnceAndSkipsNonRunningTypes`
  - Confirms each session is claimed by at most one activity and non-running activity types are skipped.

- Garmin rating and laps
  - `testNewGarminRunBringsItsRatingAndLaps`, `testRunAlreadyInTheAppGetsItsGarminRatingAndLapsOnce`, `testStandaloneRunAlreadyInTheAppGetsItsGarminRating`: a new run brings them, a run that was already there gets them on the next sync, and only that counts as news.
  - `testKilometreLapsArriveWithoutBeingNewsForTheCoach`: the kilometres of a steady run are only a picture, no reason for a new plan.
  - `testRatingCorrectedInGarminReplacesTheEarlierOne`, `testSyncWithoutRatingOrLapsKeepsWhatTheRunHas`: a correction in Garmin follows, a missing key changes nothing.
  - `testRatingChangedInTheAppStaysAfterTheNextSync`, `testSavingARunWithTheSameRatingKeepsFollowingGarmin`, `testGarminRatingCountsOverTheManualLogItReplaces`: Garmin's rating counts until the athlete changes it in the app.
  - `testSavingOnlyANoteKeepsARatingThatArrivedMeanwhile`, `testChangingOnlyTheEffortKeepsTheFeel`: saving the run screen only changes what the athlete touched.
  - `testVeryWeakGarminFeelKeepsTheRunCompleted`, `testVeryWeakGarminFeelGivesACorrectedPartialRunItsFullCredit`: only "very weak" chosen in the app turns a session into a deload.
  - `testSavingAnUnratedRunWithoutChoosingARatingKeepsItUnrated`, `testEffortWithoutAFeelLeavesTheFeelUnknown`, `testOlderUnratedRunCountsAsUnrated`, `testEffortAloneDoesNotMakeAnOlderUnratedRunFeelNormal`: the app never makes up a rating.
  - `testRepetitionLapsAreTheWorkLegsOfAStructuredRun`, `testOnlyQualityRunsHaveRepetitions`: which laps count as repetitions.

- The blocks of a run (`RunBlocks`)
  - `testAPlannedRunHasABlockForEveryStep`, `testAPlannedSteadyRunHasABlockPerKilometre`, `testPlannedStridesStandOutInAnEasyRun`, `testEveryKilometreOfARaceIsHard`: a planned run is drawn from its steps, a steady one per kilometre.
  - `testAPlannedRunWithoutAPaceTakesItsPlannedTime`, `testAPlannedTimeThatCannotBeRightStillGivesEasyPartsThatLookEasy`: the easy parts fill the planned time and always look easier than the hard part.
  - `testAFinishedRunHasABlockForEveryLeg`, `testAFinishedSteadyRunHasABlockPerKilometre`, `testOnlyTheStridesOfAFinishedEasyRunStandOut`: a finished run is drawn from its laps.
  - `testAFinishedRunWithoutLapsHasItsAverageInEveryKilometre`: with only an average, the picture says so and does not call the hard part of a quality run easy.
  - `testABlockIsAsWideAsItLasts`, `testAShortSprintStaysVisibleInALongRun`, `testMoreBlocksThanFitShareTheWidth`, `testAPictureWithoutAWidthStillHasAPlaceForEveryBlock`: the width is the time, and a sprint never disappears.
  - `testAFasterBlockIsHigherOnAScaleThatIsTheSameForEveryRun`: the height is the pace; an easy run is as low on its own as next to a fast one.
  - `testThePartsOfAPlannedRunHaveTheirNameAboveTheirBlocks`, `testAPartOfAFinishedRunHasItsPlannedNameWhenAllOfItWasRun`, `testLabelsOnOneLineNeverTouch`: the names above the blocks.
  - `testTheTimeScaleFollowsTheBlocks`, `testTheKilometresOfASteadyRunAreCounted`: the minutes or kilometres under them.
  - `testAStopInOneKilometreHidesNoPaces`, `testNarrowKilometresHaveUprightPacesAlsoAfterAStop`, `testTheKilometresOfASteadyRunAllHaveAPaceOrNoneHas`, `testAPaceAboveALowBlockStaysUnderTheNames`: the pace in a block, or above a low one.
  - `testThePlannedPaceStandsOverThePartItWasMeantFor`, `testARunIsOnlyHeldAgainstATargetThatWasMeantForIt`: the planned pace belongs to the repetitions of a quality run or to the whole of an easy one.
  - `testTheHeadlineNamesWhatTheRunWasAbout`, `testRepetitionsPlannedOnHeartRateShowTheHeartRateThatWasRun`: the average pace, the time for a 5K test, and the heart rate where the plan asked for one.
  - `testRepetitionsAreComparedWithThePlannedPaceInWords`, `testAFewSecondsPerKilometreStillMeetThePlannedPace`: how many repetitions met the plan, were faster or slower. For a steady run the whole kilometres are counted.
  - `testTheTimeOfAShortRepetitionHasTenths`: tenths below a minute, with the region's decimal sign.
  - `testTodayShowsTheRunThatWasFinishedToday`: the last finished run of today goes on Today, steady runs too.
  - `testTheWatchGivesTheTimeOfAFiveKTest`: one timed block of 5 km fills in the test's time; other runs do not.

### Training Calendar

- `testADayHasItsSessionsWithWhatBecameOfThem`: runs first, then runs outside the plan, then strength; each with its log and open, done or missed.
- `testTheListRunsForwardToTheEndOfThePlan`: weeks and days in one direction; empty days only from today to the end of the plan, and an empty week stays.
- `testAnEmptyDayIsOnlyARestDayInsideThePlan`: rest day, not planned yet, no training, and nothing planned at all.
- `testAWeekCountsEveryRunOnce`: the week total has runs outside the plan, not the same run twice, and what is still open apart.
- `testTheRunningAtTheEndOfAWeek`: what was run, what of the planned running this week, what is planned later; 0 when every run was missed and nothing for a week without runs.
- `testTheNameOfAWeekDoesNotDependOnTheFirstDayOfTheCalendar`: "This week" and "Next week" on a Sunday, also where the calendar starts on Sunday.
- `testAMonthIsSixWholeWeeks`: also around a change of the clocks; the months run from the first training to the next month, to race day or to the end of the half year.
- `testTheLinesUnderAWorkoutThatIsOpen`, `testTheLinesUnderAWorkoutThatIsDone`: distance, time, effort and sets of what is planned; pace, best sets and effort against the plan of what was done.
- `testARunWithoutARatingAsksForOne`: a run without an effort, and a 5K test without its time.
- `testADayIsTimeTimesEffortComparedWithTheSixWeeksBefore`, `testRunningAndStrengthOfADayCountTogether`: the intensity of a day from 1 to 5, everything on it together.
- `testAfterTrainingYourOwnRatingAndTimeCount`: the plan until it is done, then the athlete's own rating and the time they ran.
- `testTheSameTrainingWeighsLessTheMoreYouHaveDone`: the fitter, the lower the score; what was missed or is older than six weeks does not count.
- `testTheStepsSayWhatIsDoneAndWhatIsStillToCome`: done before open; a day that was missed altogether has the steps it would have had.
- `testADayAlwaysHasAScoreWhenThereIsTraining`: also without a time in the plan or a rating.
- `testTheScoreOfADayIsReadAloudWithIt`: "Easy Run, done. Intensity 3 of 5". On the screen only the steps under the day say it.
- `testTheLineUnderTheNameOfTheMonth`: what was done, or what is planned in a month to come; nothing for an empty month.

### Half Year

- `testTheAppReadsTheHalfYearOfTheProxy`: the outline and the sketch as the proxy sends them.
- `testAHalfYearTheAppCannotReadNeverHoldsThePlanBack`: without one, or with one in another shape, the plan itself still arrives.
- `testTheHalfYearStaysWithThePlanItCameWith`: gone when the coach has none and after "Start a new plan", also on the same day.
- `testTheHalfYearOnlyCountsForTheRaceItLeadsTo`: out of sight once the race is taken out, one day earlier or later, or over another distance.
- `testARaceHasOneDayOnATrip`: one flag in the calendar, on the day that was chosen at home, and the countdown goes to that day.
- `testATripToAnotherTimeZoneKeepsTheHalfYear`, `testTheCoachHearsTheDayThePlanStartedOnAlsoFromAnotherTimeZone`, `testTheCoachHearsTheRaceDayThatWasChosenAtHome`: the race day is read in the time zone it was written in, and the coach hears that day too; the first day of the plan, and the training weeks with it, stay where they are.
- `testTheSketchOnlyFillsDaysTheCoachHasYetToPlan`: never over the exact plan or a real session, not in the list and not in a total.
- `testAWeekOfTheCalendarFindsItsTrainingWeek`: training weeks start on Monday, also where the calendar starts on Sunday.
- `testADayShowsTheTrainingWeekItIsIn`: a tapped Sunday belongs to the week it ends, whatever day the rows start on.
- `testADayOfATestShowsTheStrengthOnItAsWell`: a flag in the place of the runner, and the dumbbell next to it.
- `testTheMonthsGoOnToTheEndOfTheHalfYear`, `testAHalfYearThatIsOverIsNotShown`, `testAnEventThisVersionDoesNotKnowIsLeftOut`: the edges of it.
- `testAWeekAheadShowsWhatToExpect`: the from-to range at the end of a week and under the name of a month to come.
- `testAMonthOpensWithWhatThereIsToExpect`: the race, the timed 5K, or the first week of that month.
- `testTheCountdownComesFromTheHalfYear`: the planned test, or else the next one of the outline; another race has its own day.
- `testAWeekOfTheHalfYearKnowsWhatWasDoneInIt`: km, strict reps and plank seconds; half a session counts half, rounded as the coach does.
- `testTheHalfYearStartsWithTheBlockThatIsUnderWay`, `testWeeksWithTheSameAimAreOnePhase`, `testTheAimOfAFewWeeksFitsOverThem`: which weeks the charts have, and the short names over them.
- `testNoWeekIsNowBeforeTheFirstOne`: a plan that starts from Friday on counts from the next Monday; until then no week is called "Now".
- `testKilometresAreRoundedLikeTheCoachDoes`: 5.25 km is 5.3 everywhere in the app.
- `testTheAmountsAreWrittenTheWayTheyAreTrained`, `testWhatIsKnownAboutTheChosenWeek`: ranges, the scale of a chart, and the line about the chosen week.
- `testAWeekThatIsPlannedToItsEndSaysHowMuchThePlanHas`: the kilometres of the exact plan next to the range of the half year.
- `testAnExpectedResultSaysWhereTheAthleteIsNow`, `testTheStartOfAnExpectedResultIsTheBestOfThisPlan`: a range for one set with now and the goal, or "After a test".
- `testAPartOfTheHalfYearSaysWhatComesFirst`: the title and the state of every part, with what comes first when that is not running, also with words of a later coach.
- `testAWeekTheCoachHasYetToPlanIsASketch`, `testAWeekIsASketchFromItsFirstDayWithoutAPlan`: the card of a week in a month to come, and what VoiceOver says of its days.
- `testARaceInAWeekAheadSaysItsDayWhenThatIsKnown`: its name with its day, and no empty line without one.
- `testAWeekBehindTheSketchHasNoDaysYet`: such a row says that its days come later, so that they are no rest days.
- `testAChangedHalfYearSaysSoForTwoWeeks`: the coach's reason for a change.

### Journey

- `testZeroBaselineThreeWeekJourneyWithMissesAndCompletedDaysUpdatesRewards`
  - Creates a zero-baseline `ZeroPlan` profile.
  - Sets custom goals 3 weeks in advance.
  - Generates 3 weeks of sessions.
  - Marks some days missed and fills in the remaining days as completed.
  - Verifies no planned sessions remain.
  - Verifies missed/completed counts, performance logs, penalty points, streak, and consistency.

### New Plan

- `testStartNewPlanKeepsHistoryAndReplacesTheOpenPlan`
  - Removes every planned session from today on with its blocks and prescriptions; keeps completed, missed, overdue-planned and today's completed sessions.
  - Queues only the pushed Garmin workout id for deletion.
  - Keeps performance logs, run logs, readiness snapshots, rank and coach chat; clears coach plans, decisions and reads.
  - Writes the new inputs to the profile, sets `planBlockStartedAt` to now, and edits the race goal in place so its run-history baselines stay.

- `testStartNewPlanWithoutARaceRemovesTheRaceGoal`
  - Turning the race off removes the race goal; nothing is queued for Garmin.

- `testStartNewPlanAddsARaceGoalWhenThereWasNone`
  - Adds a race goal (trimmed name) and the default running days when the profile had none.

- `testPlanBlockStartReadsAsCreationDateUntilANewPlanStarts`
  - Profiles from before new plans existed read `planBlockStartedAt` as `createdAt`.

- `testCurrentNumbersAreTheBaselineRaisedByTheBestSetSinceTheBlockStart`
  - Current numbers are the coach's current level: the profile baseline, raised by the best set logged since the plan block start (the best, not the latest; older than four weeks still counts); nothing logged keeps the baseline.

- `testEasySessionsBelowTheBaselineNeverLowerTheCurrentNumbers`
  - Easy or taper sessions logged below the baseline never lower the current numbers; only a retest does.

- `testCurrentNumbersIgnoreLogsFromBeforeThePlanBlockStart`
  - After a new plan with a lower retest, higher sets logged before the block start no longer count.

- `testCurrentNumbersCountOnlyTheLastThreeMonthsOfLogs`
  - A block that started long ago counts only the last three months of logs, the same logs the coach gets.

- `testPlanInputsPrefillFromProfileAndRaceGoal`
  - The new-plan form starts from the profile, race goal and current numbers.

- `testCoachRequestSendsPlanBlockStartAsLocalMidnight`
  - `planBlockStartedAt` is encoded as the ISO date of the block start's local midnight; legacy profiles send their creation day.

- `testCoachProfileNotesCarryTheSessionLength`
  - A session length adds a "Keep each strength session within N minutes." line to the coach notes.

- `testARunHasTheSameStepsInTheAppOnTheWatchAndForTheCoach`
  - A generated run keeps its steps (a timed one with its seconds) and the coach's notes; the watch sync and the next coach request carry the same steps.

- `testTheAppListsARunTheWayTheWatchWalksThroughIt`
  - One line per step with equal repetitions together: strides, intervals, hills, tempo blocks with a jog between them, the 5K test. The repetitions, tempo blocks and strides count as the hard part, which stands out. A run in one block has no list.

## Current Automated UI Tests

- `testOnboardingScreenShowsGoalSetup`
  - Launches the app in UI-test mode.
  - Verifies onboarding shows the app's name, Groove.
  - Verifies profile creation is available without seeding a local plan.

- `testOpeningScreenShowsAndLeaves`
  - Verifies the opening screen goes away by itself and the first screen can be used.

- `testMainShellAndCoachGeneratorSurfaceAfterOnboarding`
  - Completes onboarding with default values.
  - Verifies Today opens with the AI-only empty plan state.
  - Opens Coach.
  - Verifies Coach shows the coach read, the ready-for-the-first-week status, automatic plan status, no `Plan my week` action, and no manual coach-read refresh action.

- `testCalendarShowsEmptyAIOnlyStateAfterOnboarding`
  - Completes onboarding.
  - Verifies the month and the list both have the name of the month, say once that nothing is planned yet, and call no day a rest day.

- `testCalendarMonthShowsTheChosenDay`
  - Uses launch arguments `UITesting`, `SeedTwoWeeksActivity`, `SeedSpeedGoal`, `SeedMonthsOfTraining` and `SeedHalfYear`.
  - Verifies the month starts with the workouts of today, without explaining again how heavy the day is, what the month adds up to, the countdown to the first timed 5K, and a total of the running at the end of each week.
  - Taps another day: its workouts replace those of today, and one of them opens.
  - Pages to the next month: its week is a sketch with what to expect, and says when the exact workouts come.
  - Pages two months back: the name and the totals of that month. The Today button, a second tap on the tab, and another tab in between lead back.

- `testCalendarListOpensAtTodayAndFindsItsWayBack`
  - With months of training above it, the list opens with today near the top.
  - Verifies the Today button appears once today is out of sight, and that the header names the month in sight. The button, a second tap on the tab, and another tab in between bring today and its month back to the same place.

- `testCalendarHalfYearShowsWhatToExpect`
  - Uses launch arguments `UITesting`, `SeedTwoWeeksActivity`, `SeedSpeedGoal` and `SeedHalfYear`.
  - Verifies the expected results and that the charts start at this week. A tap and a sideways slide choose a week in all charts, and "Now" leads back; up and down scrolls, also when it starts on a chart.
  - Verifies the part that is under way is open and another one opens with a tap. A second tap on the tab goes back to this week.

- `testFinishedStrengthSessionShowsWhatWasLogged`
  - Verifies the row of a finished strength session has its best sets and effort against the plan, and that a tap shows everything that was logged.

- `testProgressScreenAfterOnboarding`
  - Completes onboarding.
  - Tests the Progress overview: streak, best, missed trainings, and embedded lift rings.

- `testCoachReadAndAdvancedControlsAfterOnboarding`
  - Completes onboarding.
  - Tests the passive Coach read surface and the Advanced disclosure with model and proxy status controls.

- `testProfileResetFlowUsesAIOnlyPlanCreation`
  - Completes onboarding.
  - Tests Profile/Settings, confirms local fallback controls are absent, verifies reminder toggle/time picker, reset alert, and reset returning to onboarding.

- `testStartNewPlanKeepsHistoryAndClearsTheOpenPlan`
  - Launches with the seeded two-week activity fixture and opens Profile > Start a new plan.
  - Verifies the form is pre-filled (race name, kept current numbers 8 / 28 / 1:35), picks a session length and confirms.
  - Planning takes the offline path (UI tests never call the proxy) and shows "Waiting for the coach".
  - Verifies Calendar keeps history with nothing planned, Coach shows "Coach read needed" instead of the old read, and Progress keeps its data.

- `testTwoWeekSeedPreviewDataSurfaces`
  - Launches with the seeded two-week activity fixture.
  - Verifies the seeded Garmin run does not render a feedback button.
  - Verifies the calendar list with a rest day, the details of a workout to come, Progress readiness and running volume (longest run), and the coach read headline plus last-updated timestamp.

- `testFinishedRunShowsItsGarminRatingAndRepetitions`
  - Launches with the seeded 5K goal and opens a finished interval run from Calendar.
  - Verifies the repetitions with their time and pace, their average against the plan, and the effort and feel that came from Garmin.
  - Opens a run nobody rated and verifies the screen suggests no rating.

- `testEveryRunIsDrawnInBlocks`
  - Uses launch arguments `UITesting`, `SeedTwoWeeksActivity` and `SeedSpeedGoal`.
  - Verifies the run of today, a run that is still to come and a finished steady run each show their blocks, the steady one with the pace of every kilometre.

- `testTodayShowsTheRepetitionsOfTheRunThatWasJustFinished`
  - Launches with the sprints finished today.
  - Verifies Today shows their picture with the average against the plan, and that a tap opens the run with every repetition.

- `testCoachChatAnswersSixConnectedQuestionsWithSeededTrainingData`
  - Skipped unless a local proxy answers `/health` (set `TEST_RUNNER_COACH_PROXY_ENDPOINT` to point at another port).
  - Asks the six starter questions on seeded data and waits for twelve messages, with follow-up chips under the last answer and nothing marked not sent.
  - Against a proxy without an OpenAI key, checks the fixed quick-answer copy; model answers vary, so only their shape is checked.
  - Clears the conversation and verifies the starter state returns.

## Screen Coverage Checklist

- Onboarding
  - Covered: default setup and profile creation.
  - Covered indirectly: custom goals and zero baseline through unit journey test.
  - Still useful: UI-level editing of all numeric onboarding fields.

- Today
  - Covered: AI-only empty state, consistency card.
  - Still useful: AI-generated prescription card, log session, mark missed, week processed.
  - Still useful: popover copy for every exercise info button.

- Log Sheet
  - Covered: save default logged values for planned sessions.
  - Still useful: editing numeric log fields, support-only sessions, pain/fatigue deload UI path.

- Progress
  - Covered: overview, consistency, penalties, Lifts, History, Consistency navigation.
  - Still useful: progress rings after varied pull-up/push-up/plank values.

- Consistency
  - Covered: consistency details screen and benchmark anchors.
  - Still useful: score behavior after varied completion and miss patterns.

- Coach
  - Covered: automatic plan status, Context model settings, Rules.
  - Covered in unit tests: technical AI output validation and accepted AI conversion.
  - Still useful: UI-level proxy unavailable and missing API key messages.

- Calendar
  - Covered: empty before AI generation, the month with the chosen day, the list and its way back to today, finished runs and strength sessions.
  - Covered in unit tests: order of days and weeks, rest days, totals, months, and the lines under a workout, deload included.
  - Covered: the half year with its charts and parts, and its sketch in a month to come. Unit tests cover how it is read, kept and written out.
  - `DesignScreenshotTour/testCaptureCalendar` captures the month and the list with months of training, `testCaptureHalfYear` the half year.

- Profile/Settings
  - Covered: profile screen, fallback controls absent, reminder toggle/time picker presence, destructive reset alert.
  - Still useful: reminders authorization allowed/denied paths with a mock notification scheduler.

## Recommended Additional Tests

### High Priority

- Add UI test for custom onboarding values:
  - Set name, baseline measurements, custom goals, sessions per week, and target date.
  - Verify Today goal strip reflects those goals.

- Add unit test for no pull-up bar:
  - Generate a plan without `pullUpBar`.
  - Verify no pull-up-bar exercises are prescribed.

- Add unit test for support-only session logging:
  - Confirm support-only sessions preserve latest goal measurements and do not force unrelated max logging.

- Add unit test for deload persistence:
  - Save a painful/high-fatigue log.
  - Verify session status becomes `deload`.
  - Verify a clamped coach plan and `auto-deload` decision are stored.

- Add UI test for Coach proxy error display:
  - Point proxy URL to an unavailable endpoint.
  - Open Advanced and tap `Regenerate plan`.
  - Verify the user-facing error explains how to start the proxy.

### Medium Priority

- Add UI test for exercise info popover:
  - Open info for pull-up, push-up, plank, and support exercises.
  - Verify target/rest/effort/context text is visible.

- Add unit test for current-week replacement boundaries:
  - Verify replacement does not delete past planned sessions.
  - Verify replacement does not delete future completed sessions.

- Add unit test for consistency score boundaries:
  - Verify missed and completed sessions clamp consistency at zero and update streaks correctly.

- Add UI test for reset cancellation:
  - Tap reset.
  - Cancel the alert.
  - Verify profile data remains.

### Lower Priority / Regression Safety

- Add snapshot or screenshot checks for every primary screen after the light redesign.
- Add accessibility identifier checks for primary actions.
- Add launch test for non-UI-testing persistence with CloudKit fallback behavior.
- Add test coverage for large text sizes and small-screen layout.
- Add test coverage for empty history, empty plans, and all sessions processed.
- Add proxy script tests for invalid JSON, schema mismatch, and OpenAI non-2xx responses.

## Manual Verification Notes

When doing manual QA on the simulator, use this sequence:

1. Start fresh and verify onboarding.
2. Create a zero-baseline profile with goals 3 weeks out.
3. Open Today and verify the AI-only empty state.
4. Generate a week from Coach through the hosted proxy.
5. Return to Today and inspect consistency, compact prescription rows, checkboxes, and readiness.
6. Check off the due session.
7. Let the next due day roll forward or use test data to verify missed automation.
8. Verify `Week processed`.
9. Inspect Progress overview, embedded lift rings, and Consistency.
10. Inspect Coach generator, Context, Rules.
11. Inspect Calendar, as a month, as a list and as a half year.
12. Inspect Profile/Settings and reset.
13. Rerun the full automated test suite.
